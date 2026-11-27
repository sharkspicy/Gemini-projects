import ExcelJS from 'exceljs';
import { v4 as uuidv4 } from 'uuid';
import type { Candidate, HiringRecord } from '../../shared/types.js';

/**
 * 导入《招聘面试邀约统计表》Excel（智能识别表头行，兼容空标题行）
 */
export async function parseHiringExcel(filePath: string, sourceFile: string): Promise<HiringRecord[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  // 优先找名为「招聘面试邀约统计表」的 Sheet，否则找包含「应聘者姓名」的 Sheet
  let targetSheet = workbook.worksheets.find((ws) => ws.name.includes('统计表') || ws.name.includes('面试'));
  if (!targetSheet) {
    for (const ws of workbook.worksheets) {
      let found = false;
      ws.eachRow((row, rowNumber) => {
        if (rowNumber <= 5) {
          const vals = row.values as unknown[];
          if (vals.some((v) => typeof v === 'string' && /应聘者姓名|候选人|应聘职务/.test(v))) {
            found = true;
          }
        }
      });
      if (found) {
        targetSheet = ws;
        break;
      }
    }
  }
  if (!targetSheet) targetSheet = workbook.worksheets[0];
  if (!targetSheet) return [];

  // 定位表头行
  let headerRowIdx = 1;
  const colMap: Record<string, number> = {};

  for (let r = 1; r <= Math.min(6, targetSheet.rowCount); r++) {
    const row = targetSheet.getRow(r);
    const map: Record<string, number> = {};
    row.eachCell((cell, colNumber) => {
      const text = cellToString(cell.value).trim();
      if (!text) return;
      if (/序号/.test(text)) map.seq_no = colNumber;
      else if (/招聘负责人|负责人|HR/i.test(text)) map.recruiter = colNumber;
      else if (/面试日期|日期|时间/.test(text)) map.interview_date = colNumber;
      else if (/应聘部门|部门/.test(text)) map.department = colNumber;
      else if (/应聘职务|应聘岗位|职位|岗位/.test(text)) map.position = colNumber;
      else if (/应聘者姓名|姓名|候选人/.test(text)) map.candidate_name = colNumber;
      else if (/性别/.test(text)) map.gender = colNumber;
      else if (/年龄/.test(text)) map.age = colNumber;
      else if (/籍贯|户籍/.test(text)) map.hometown = colNumber;
      else if (/最高学历|学历/.test(text)) map.education = colNumber;
      else if (/毕业院校|学校/.test(text)) map.school = colNumber;
      else if (/专业/.test(text)) map.major = colNumber;
      else if (/联系电话|手机|电话/.test(text)) map.phone = colNumber;
      else if (/邮箱|Email/i.test(text)) map.email = colNumber;
      else if (/面试结果|结果|状态/.test(text)) map.result = colNumber;
      else if (/备注|评价/.test(text)) map.notes = colNumber;
    });

    if (map.candidate_name || (map.department && map.position)) {
      headerRowIdx = r;
      Object.assign(colMap, map);
      break;
    }
  }

  const records: HiringRecord[] = [];
  const now = new Date().toISOString();

  for (let r = headerRowIdx + 1; r <= targetSheet.rowCount; r++) {
    const row = targetSheet.getRow(r);
    const get = (field: string) => (colMap[field] ? cellToString(row.getCell(colMap[field]).value).trim() : '');
    const candidateName = get('candidate_name');
    const department = get('department');
    const position = get('position');

    if (!candidateName && !position) continue;
    if (/总计|合计|小计/.test(candidateName) || /总计|合计/.test(department)) continue;

    records.push({
      id: uuidv4(),
      seq_no: get('seq_no') || String(records.length + 1),
      recruiter: get('recruiter'),
      interview_date: formatExcelDate(colMap.interview_date ? row.getCell(colMap.interview_date).value : ''),
      department: department || '未分类',
      position,
      candidate_name: candidateName,
      gender: get('gender'),
      age: get('age'),
      hometown: get('hometown'),
      education: get('education'),
      school: get('school'),
      major: get('major'),
      phone: get('phone'),
      email: get('email'),
      result: get('result') || '初试',
      notes: get('notes'),
      source_file: sourceFile,
      created_at: now,
    });
  }

  return records;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (obj.richText && Array.isArray(obj.richText)) {
      return obj.richText.map((t: any) => t.text || '').join('');
    }
    if (obj.result !== undefined) return String(obj.result);
    if (obj.text !== undefined) return String(obj.text);
  }
  return String(val);
}

function formatExcelDate(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const str = cellToString(val).trim();
  // 处理 Excel 序列号日期
  if (/^\d{5}$/.test(str)) {
    const serial = Number(str);
    const utcDays = Math.floor(serial - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }
  return str.replace(/[./]/g, '-').slice(0, 10);
}

/**
 * 导出候选人库 Excel（支持一键隐私脱敏，方便发给用人经理）
 */
export async function buildCandidatesWorkbook(candidates: Candidate[], desensitize = false): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('候选人人才库');

  ws.columns = [
    { header: '姓名', key: 'name', width: 12 },
    { header: '复核状态', key: 'review_status', width: 12 },
    { header: '来源平台', key: 'source_platform', width: 12 },
    { header: '目标岗位', key: 'target_position', width: 22 },
    { header: '性别', key: 'gender', width: 8 },
    { header: '年龄', key: 'age', width: 8 },
    { header: '工龄(年)', key: 'work_years', width: 10 },
    { header: '稳定性分级', key: 'stability', width: 18 },
    { header: '最高学历', key: 'education_level', width: 12 },
    { header: '统招全日制', key: 'is_full_time', width: 12 },
    { header: '毕业院校', key: 'school', width: 20 },
    { header: '专业', key: 'major', width: 16 },
    { header: '期望薪资', key: 'expected_salary', width: 16 },
    { header: '意向城市', key: 'target_city', width: 12 },
    { header: '求职状态', key: 'job_status', width: 16 },
    { header: '管理人数', key: 'team_size', width: 10 },
    { header: '证书资质', key: 'certificates', width: 22 },
    { header: '擅长产品/制程', key: 'pcb_info', width: 28 },
    { header: '联系电话', key: 'phone', width: 16 },
    { header: '微信号', key: 'wechat', width: 16 },
    { header: '最近公司/职位', key: 'latest_work', width: 32 },
    { header: '备注', key: 'notes', width: 28 },
  ];

  ws.getRow(1).font = { bold: true };

  for (const c of candidates) {
    const latest = c.work_experience?.[0];
    const maskPhone = (p: string) => (p && p.length >= 7 ? `${p.slice(0, 3)}****${p.slice(-4)}` : p);
    ws.addRow({
      name: desensitize && c.name ? `${c.name[0]}**` : c.name,
      review_status: c.review_status === 'verified' ? '已复核' : '待复核',
      source_platform: c.source_platform,
      target_position: c.target_position,
      gender: c.gender,
      age: c.age ?? '',
      work_years: c.work_years ?? '',
      stability: c.stability_info?.level || '待评估',
      education_level: c.education_level,
      is_full_time: c.is_full_time === true ? '是' : c.is_full_time === false ? '否' : '待核实',
      school: c.school,
      major: c.major,
      expected_salary: c.expected_salary_text || (c.expected_salary_min ? `${c.expected_salary_min}-${c.expected_salary_max ?? c.expected_salary_min}K` : ''),
      target_city: c.target_city,
      job_status: c.job_status,
      team_size: c.team_size ?? '',
      certificates: (c.certificates || []).join('、'),
      pcb_info: [...(c.pcb_products || []), ...(c.pcb_processes || [])].join('、'),
      phone: desensitize ? maskPhone(c.phone) : c.phone,
      wechat: desensitize && c.wechat ? '***已脱敏***' : c.wechat,
      latest_work: latest ? `${latest.company} / ${latest.title}` : '',
      notes: c.notes,
    });
  }

  return wb;
}

/**
 * 导出标准《招聘面试邀约统计表》Excel（与你原有统计表格式完全对齐）
 */
export async function buildHiringRecordsWorkbook(records: HiringRecord[]): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('招聘面试邀约统计表');

  ws.addRow(['招聘面试邀约统计表']);
  ws.mergeCells('A1:P1');
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.getCell('A1').alignment = { horizontal: 'center' };

  ws.addRow([
    '序号', '招聘负责人', '面试日期', '应聘部门', '应聘职务', '应聘者姓名',
    '性别', '年龄', '籍贯地', '最高学历', '毕业院校', '专业',
    '联系电话', '邮箱地址', '面试结果', '备注',
  ]);
  ws.getRow(2).font = { bold: true };

  records.forEach((r, idx) => {
    ws.addRow([
      idx + 1, r.recruiter, r.interview_date, r.department, r.position, r.candidate_name,
      r.gender, r.age, r.hometown, r.education, r.school, r.major,
      r.phone, r.email, r.result, r.notes,
    ]);
  });

  ws.columns.forEach((col) => {
    col.width = 15;
  });

  return wb;
}
