import type {
  BenchmarkCompany,
  Candidate,
  DimensionScore,
  Job,
  MatchDetail,
  RedlineAlert,
  RedlineRule,
  ScoringWeights,
} from '../../shared/types.js';
import { DEFAULT_SCORING_WEIGHTS } from '../../shared/types.js';
import { evaluateDutyWithDeepSeek } from './deepseek.js';

const EDU_RANK: Record<string, number> = {
  '不限': 0,
  '中专/高中': 1,
  '中专': 1,
  '高中': 1,
  '大专': 2,
  '专科': 2,
  '本科': 3,
  '硕士': 4,
  '博士': 5,
};

function eduRank(edu?: string): number {
  if (!edu) return 0;
  for (const [k, v] of Object.entries(EDU_RANK)) {
    if (edu.includes(k)) return v;
  }
  return 0;
}

/**
 * 10 维度适配度打分 + 岗位自定义红线检测
 */
export async function scoreCandidateForJob(
  candidate: Candidate,
  job: Job,
  benchmarks: BenchmarkCompany[],
  useAi = false
): Promise<MatchDetail> {
  const weights: ScoringWeights = { ...DEFAULT_SCORING_WEIGHTS, ...(job.weights || {}) };
  const totalWeight = Object.values(weights).reduce((a, b) => a + (Number(b) || 0), 0) || 100;

  const fullText = [
    candidate.target_position,
    candidate.skills.join(' '),
    candidate.pcb_products.join(' '),
    candidate.pcb_processes.join(' '),
    candidate.certificates.join(' '),
    candidate.work_experience.map((w) => `${w.company} ${w.title} ${w.summary || ''}`).join(' '),
    candidate.raw_text.slice(0, 4000),
  ]
    .join(' ')
    .toLowerCase();

  const highlights: string[] = [];
  const risks: string[] = [];

  // 1. 工作年限
  let yearsScore = 60;
  let yearsReason = '工作年限缺失，待人工复核';
  if (candidate.work_years !== null && candidate.work_years !== undefined) {
    const wy = candidate.work_years;
    const minY = job.min_years ?? 0;
    const maxY = job.max_years ?? 30;
    if (wy >= minY && wy <= maxY) {
      yearsScore = 100;
      yearsReason = `${wy}年经验，完全符合岗位要求 (${minY}~${maxY}年)`;
      if (wy >= minY + 2) highlights.push(`${wy}年资深经验`);
    } else if (wy < minY) {
      const gap = minY - wy;
      yearsScore = Math.max(20, Math.round(100 - gap * 22));
      yearsReason = `${wy}年经验，低于岗位最低要求 ${minY}年`;
      if (gap >= 2) risks.push(`工作年限偏短（差${gap.toFixed(1)}年）`);
    } else {
      yearsScore = 82;
      yearsReason = `${wy}年经验，高于上限 ${maxY}年（需评估精力与薪资匹配）`;
    }
  }

  // 2. 学历
  let eduScore = 55;
  let eduReason = '学历信息缺失，待复核';
  const cRank = eduRank(candidate.education_level);
  const jRank = eduRank(job.min_education);
  if (cRank > 0) {
    if (cRank >= jRank) {
      eduScore = 100;
      eduReason = `${candidate.education_level}${candidate.is_full_time === true ? '(统招全日制)' : candidate.is_full_time === false ? '(非全日制)' : ''}，符合${job.min_education}要求`;
      if (job.require_full_time && candidate.is_full_time === false) {
        eduScore = 45;
        eduReason = `${candidate.education_level}(非全日制)，岗位要求统招全日制`;
        risks.push('非全日制学历');
      }
    } else {
      eduScore = Math.max(25, 100 - (jRank - cRank) * 35);
      eduReason = `${candidate.education_level}，低于岗位要求 ${job.min_education}`;
      risks.push(`学历低于要求(${candidate.education_level} < ${job.min_education})`);
    }
  }

  // 3. 年龄
  let ageScore = 65;
  let ageReason = '年龄缺失，待复核';
  if (candidate.age) {
    const minA = job.min_age ?? 20;
    const maxA = job.max_age ?? 50;
    if (candidate.age >= minA && candidate.age <= maxA) {
      ageScore = 100;
      ageReason = `${candidate.age}岁，在理想区间 (${minA}~${maxA}岁)`;
    } else if (candidate.age > maxA) {
      const diff = candidate.age - maxA;
      ageScore = Math.max(20, 100 - diff * 12);
      ageReason = `${candidate.age}岁，超出上限 ${maxA}岁`;
      if (diff >= 3) risks.push(`年龄超上限(${candidate.age}岁)`);
    } else {
      ageScore = 80;
      ageReason = `${candidate.age}岁，略年轻于 ${minA}岁`;
    }
  }

  // 4. 是否对标公司
  let benchScore = 45;
  let benchReason = '未命中已维护的对标企业库';
  const matchedBench: string[] = [];
  let bestTier: string | null = null;
  const companyText = [
    ...candidate.work_experience.map((w) => w.company),
    candidate.raw_text.slice(0, 3000),
  ]
    .join(' ')
    .toLowerCase();

  for (const b of benchmarks) {
    const names = [b.name, ...(b.aliases || [])].filter((x) => x && x.length >= 2);
    if (names.some((n) => companyText.includes(n.toLowerCase()))) {
      matchedBench.push(`${b.name}(${b.tier})`);
      if (b.tier === 'Tier 1') bestTier = 'Tier 1';
      else if (b.tier === 'Tier 2' && bestTier !== 'Tier 1') bestTier = 'Tier 2';
      else if (!bestTier) bestTier = 'Tier 3';
    }
  }
  if (bestTier === 'Tier 1') {
    benchScore = 100;
    benchReason = `命中头部对标企业：${matchedBench.slice(0, 3).join('、')}`;
    highlights.push(`头部对标厂背景(${matchedBench[0]})`);
  } else if (bestTier === 'Tier 2') {
    benchScore = 85;
    benchReason = `命中重点对标企业：${matchedBench.slice(0, 3).join('、')}`;
    highlights.push(`对标企业背景(${matchedBench[0]})`);
  } else if (bestTier === 'Tier 3') {
    benchScore = 70;
    benchReason = `命中行业相关企业：${matchedBench.slice(0, 3).join('、')}`;
  } else if (/pcb|线路板|电路板|印制板|覆铜板|fpc|hdi|载板/i.test(fullText)) {
    benchScore = 65;
    benchReason = '具备PCB/电子制造背景（非头部白名单）';
  }

  // 5. 岗位匹配（职类 + 职级 + 目标岗位词）
  let posScore = 50;
  let posReason = '岗位名称匹配度一般';
  const candidateTitles = [
    candidate.target_position,
    ...candidate.work_experience.map((w) => w.title),
  ]
    .filter(Boolean)
    .join(' ');
  const jobKeywords = extractTitleTokens(`${job.title} ${job.category} ${job.level}`);
  const hitTokens = jobKeywords.filter((tk) => candidateTitles.toLowerCase().includes(tk.toLowerCase()) || fullText.includes(tk.toLowerCase()));

  if (jobKeywords.length > 0) {
    const ratio = hitTokens.length / jobKeywords.length;
    posScore = Math.min(100, Math.round(35 + ratio * 65));
    posReason = hitTokens.length > 0
      ? `命中岗位关键词：${hitTokens.slice(0, 4).join('、')}`
      : '历任职位与目标岗位名称关联度偏低';
  }
  // 经理/总监岗额外核查职级
  if (/经理|总监|主管|课长/.test(job.level || job.title)) {
    if (/经理|总监|主管|课长|负责人|副总/.test(candidateTitles) || (candidate.team_size && candidate.team_size >= 3)) {
      posScore = Math.min(100, posScore + 12);
      highlights.push('具备管理职级经验');
    } else {
      posScore = Math.max(25, posScore - 20);
      risks.push('目标为管理岗，但简历未见明显带队/管理职级');
    }
  }

  // 6. 岗位职责与技能匹配
  let dutyScore = 55;
  let dutyReason = '基于技能词典与职责关键词评估';
  const reqSkills = job.required_skills || [];
  if (reqSkills.length > 0) {
    const matchedSkills = reqSkills.filter((sk) => fullText.includes(sk.toLowerCase()));
    const skillRatio = matchedSkills.length / reqSkills.length;
    dutyScore = Math.min(100, Math.round(25 + skillRatio * 75));
    dutyReason = matchedSkills.length > 0
      ? `命中 ${matchedSkills.length}/${reqSkills.length} 项核心技能（${matchedSkills.slice(0, 5).join('、')}）`
      : `未在简历中发现核心要求技能（${reqSkills.slice(0, 4).join('、')}）`;
    if (skillRatio >= 0.6) highlights.push(`核心技能高契合(${matchedSkills.slice(0, 3).join('/')})`);
    else if (skillRatio < 0.25) risks.push('核心专业技能命中率偏低');
  }

  let usedAi = false;
  let aiComment: string | undefined;
  if (useAi) {
    const aiRes = await evaluateDutyWithDeepSeek(candidate, job);
    if (aiRes) {
      usedAi = true;
      dutyScore = Math.round(dutyScore * 0.4 + aiRes.dutyScore * 0.6);
      dutyReason = `DeepSeek 语义评估 ${aiRes.dutyScore}分：${aiRes.comment}`;
      aiComment = aiRes.comment;
      highlights.push(...aiRes.highlights);
      risks.push(...aiRes.risks);
    }
  }

  // 7. 稳定性（一年一跳 vs 三年以上一跳）
  let stabScore = 60;
  const stab = candidate.stability_info;
  let stabReason = stab?.note || '工作时间段不完整，待人工核实';
  if (stab && stab.level) {
    if (stab.level === '极稳(≥3年/跳)') {
      stabScore = 100;
      highlights.push(`极度稳定(均在职${(stab.avg_tenure_months / 12).toFixed(1)}年)`);
    } else if (stab.level === '较稳(2~3年/跳)') {
      stabScore = 85;
    } else if (stab.level === '偏频繁(1~2年/跳)') {
      stabScore = 58;
      risks.push(`稳定性一般(均${stab.avg_tenure_months}个月/段)`);
    } else if (stab.level === '高风险(一年一跳)') {
      stabScore = 25;
      risks.push(`跳槽频繁预警(均${stab.avg_tenure_months}个月/段)`);
    }
  }

  // 8. 求职意向度
  let intentScore = 65;
  let intentReason = `求职状态：${candidate.job_status || '未知'}`;
  if (candidate.job_status === '离职-随时到岗') {
    intentScore = 100;
    intentReason = '已离职随时到岗，求职意向极高';
    highlights.push('随时可到岗');
  } else if (candidate.job_status === '在职-急看机会') {
    intentScore = 88;
    intentReason = '在职积极看机会，意向度高';
  } else if (candidate.job_status === '在职-观望') {
    intentScore = 55;
    intentReason = '在职观望状态，需重点挖掘跳槽动机';
  }

  // 9. 意向城市
  let cityScore = 65;
  let cityReason = '意向城市缺失，待确认';
  const jCity = (job.target_city || '').replace(/市$/, '');
  const cCity = `${candidate.target_city || ''} ${candidate.current_city || ''} ${candidate.hometown || ''}`;
  if (jCity && cCity.trim()) {
    if (candidate.target_city?.includes(jCity) || candidate.current_city?.includes(jCity)) {
      cityScore = 100;
      cityReason = `意向/现居城市与岗位地点(${jCity})完全一致`;
    } else if (candidate.accept_relocation_shift?.includes('接受异地')) {
      cityScore = 80;
      cityReason = `非本地但已确认接受异地调动`;
    } else if (cCity.includes('广东') && ['深圳', '东莞', '惠州', '珠海', '广州', '中山', '江门'].includes(jCity)) {
      cityScore = 75;
      cityReason = `同属珠三角/广东省内，有一定流动性`;
    } else {
      cityScore = 40;
      cityReason = `期望地(${candidate.target_city || candidate.current_city})与岗位地(${jCity})不一致`;
      risks.push(`异地求职风险(${candidate.target_city || candidate.current_city}→${jCity})`);
    }
  }

  // 10. 薪资期望范围
  let salaryScore = 65;
  let salaryReason = '期望薪资缺失，待沟通确认';
  const cMin = candidate.expected_salary_min;
  const cMax = candidate.expected_salary_max ?? cMin;
  const jMin = job.salary_min;
  const jMax = job.salary_max;
  if (cMin && jMax) {
    if (cMin <= jMax && (cMax ?? cMin) >= (jMin ?? 0)) {
      salaryScore = 100;
      salaryReason = `期望 ${cMin}${cMax && cMax !== cMin ? `~${cMax}` : ''}K，在岗位预算(${jMin ?? '?'}~${jMax}K)内`;
    } else if (cMin > jMax) {
      const overPct = Math.round(((cMin - jMax) / jMax) * 100);
      salaryScore = Math.max(15, 100 - overPct * 2);
      salaryReason = `期望底薪 ${cMin}K 超出预算上限 ${jMax}K (+${overPct}%)`;
      risks.push(`薪资超预算(+${overPct}%)`);
    } else {
      salaryScore = 88;
      salaryReason = `期望 ${cMin}K 低于预算区间，性价比高（需核实能力匹配）`;
    }
  }

  // 组装 10 维度明细
  const rawDims: Array<{ key: keyof ScoringWeights; label: string; score: number; reason: string }> = [
    { key: 'work_years', label: '工作年限', score: yearsScore, reason: yearsReason },
    { key: 'education', label: '学历要求', score: eduScore, reason: eduReason },
    { key: 'age', label: '年龄范围', score: ageScore, reason: ageReason },
    { key: 'benchmark_company', label: '对标公司', score: benchScore, reason: benchReason },
    { key: 'position_match', label: '岗位匹配', score: posScore, reason: posReason },
    { key: 'duty_match', label: '职责与技能', score: dutyScore, reason: dutyReason },
    { key: 'stability', label: '稳定性', score: stabScore, reason: stabReason },
    { key: 'intention', label: '求职意向度', score: intentScore, reason: intentReason },
    { key: 'target_city', label: '意向城市', score: cityScore, reason: cityReason },
    { key: 'salary_fit', label: '薪资期望', score: salaryScore, reason: salaryReason },
  ];

  const dimensions: DimensionScore[] = rawDims.map((d) => {
    const w = Number(weights[d.key]) || 0;
    const normWeight = Math.round((w / totalWeight) * 1000) / 10;
    const weighted = Math.round((d.score * (w / totalWeight)) * 10) / 10;
    return {
      key: d.key,
      label: d.label,
      score: d.score,
      weight: normWeight,
      weighted,
      reason: d.reason,
    };
  });

  const totalScore = Math.min(100, Math.round(dimensions.reduce((s, d) => s + d.weighted, 0)));

  // 红线规则检测（支持多选默认规则 + 岗位自定义红线）
  const redlines = evaluateRedlines(candidate, job.redlines || [], fullText);
  const redlineFailedCount = redlines.filter((r) => !r.passed).length;

  let grade: MatchDetail['grade'] = 'C';
  if (redlineFailedCount > 0) {
    grade = totalScore >= 75 ? 'C' : 'D';
  } else if (totalScore >= 88) grade = 'S';
  else if (totalScore >= 78) grade = 'A';
  else if (totalScore >= 65) grade = 'B';
  else if (totalScore >= 50) grade = 'C';
  else grade = 'D';

  return {
    total_score: totalScore,
    grade,
    dimensions,
    redlines,
    redline_failed_count: redlineFailedCount,
    highlights: Array.from(new Set(highlights)).slice(0, 5),
    risks: Array.from(new Set(risks)).slice(0, 5),
    used_ai: usedAi,
    ai_comment: aiComment,
  };
}

function evaluateRedlines(candidate: Candidate, rules: RedlineRule[], fullText: string): RedlineAlert[] {
  const alerts: RedlineAlert[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;

    switch (rule.type) {
      case 'full_time_degree': {
        const reqRank = eduRank(rule.value || '本科');
        const cRank = eduRank(candidate.education_level);
        if (cRank < reqRank) {
          alerts.push({
            rule_id: rule.id,
            label: rule.label,
            passed: false,
            reason: `学历为「${candidate.education_level || '未知'}」，未达「${rule.value}」红线`,
          });
        } else if (candidate.is_full_time === false) {
          alerts.push({
            rule_id: rule.id,
            label: rule.label,
            passed: false,
            reason: `明确为非全日制学历，触发统招全日制红线`,
          });
        } else if (candidate.is_full_time === null) {
          alerts.push({
            rule_id: rule.id,
            label: rule.label,
            passed: false,
            reason: `学历达标但「是否全日制」未核实，请人工复核确认`,
          });
        } else {
          alerts.push({ rule_id: rule.id, label: rule.label, passed: true, reason: `统招全日制${candidate.education_level}，通过` });
        }
        break;
      }

      case 'required_cert': {
        const cert = (rule.value || '').trim();
        const hasCert =
          candidate.certificates.some((c) => c.toLowerCase().includes(cert.toLowerCase())) ||
          fullText.includes(cert.toLowerCase());
        alerts.push({
          rule_id: rule.id,
          label: rule.label,
          passed: hasCert,
          reason: hasCert ? `已匹配到必备证书「${cert}」` : `未检测到必备证书「${cert}」（如已持有请人工复核勾选）`,
        });
        break;
      }

      case 'pcb_industry': {
        const hasPcb =
          candidate.pcb_products.length > 0 ||
          candidate.pcb_processes.length > 0 ||
          /pcb|线路板|电路板|印制板|覆铜板|fpc|hdi|载板|深南|景旺|胜宏|沪电|鹏鼎|生益|兴森|崇达|健鼎|欣兴/i.test(fullText);
        alerts.push({
          rule_id: rule.id,
          label: rule.label,
          passed: hasPcb,
          reason: hasPcb ? '具备PCB/电子制造行业相关背景' : '简历中未识别到PCB/线路板行业经验',
        });
        break;
      }

      case 'max_age': {
        const maxAge = Number(rule.value) || 45;
        if (!candidate.age) {
          alerts.push({ rule_id: rule.id, label: rule.label, passed: false, reason: `年龄未知，需人工核实是否 ≤ ${maxAge}岁` });
        } else {
          const ok = candidate.age <= maxAge;
          alerts.push({
            rule_id: rule.id,
            label: rule.label,
            passed: ok,
            reason: ok ? `${candidate.age}岁 ≤ ${maxAge}岁` : `${candidate.age}岁超出年龄红线(${maxAge}岁)`,
          });
        }
        break;
      }

      case 'min_years': {
        const minY = Number(rule.value) || 3;
        const ok = (candidate.work_years ?? 0) >= minY;
        alerts.push({
          rule_id: rule.id,
          label: rule.label,
          passed: ok,
          reason: ok ? `${candidate.work_years}年 ≥ ${minY}年` : `工龄(${candidate.work_years ?? '未知'}年)低于红线 ${minY}年`,
        });
        break;
      }

      case 'min_team_size': {
        const minTeam = Number(rule.value) || 5;
        const ok = (candidate.team_size ?? 0) >= minTeam;
        alerts.push({
          rule_id: rule.id,
          label: rule.label,
          passed: ok,
          reason: ok
            ? `管理幅度 ${candidate.team_size}人 ≥ ${minTeam}人`
            : `管理团队规模(${candidate.team_size ?? '未填写'})不足 ${minTeam}人（请复核补充）`,
        });
        break;
      }

      case 'no_job_hopping': {
        const minAvgMonths = Number(rule.value) || 18;
        const avg = candidate.stability_info?.avg_tenure_months || 0;
        if (avg === 0) {
          alerts.push({ rule_id: rule.id, label: rule.label, passed: true, reason: '暂无足够时间段数据，暂放行（建议复核）' });
        } else {
          const ok = avg >= minAvgMonths;
          alerts.push({
            rule_id: rule.id,
            label: rule.label,
            passed: ok,
            reason: ok ? `平均在职 ${avg}个月 ≥ ${minAvgMonths}个月` : `平均在职仅 ${avg}个月，触发稳定性红线(<${minAvgMonths}个月)`,
          });
        }
        break;
      }

      case 'custom_keyword': {
        const kw = (rule.value || '').trim();
        const kws = kw.split(/[,，、/|]/).map((s) => s.trim()).filter(Boolean);
        const ok = kws.length === 0 || kws.some((k) => fullText.includes(k.toLowerCase()));
        alerts.push({
          rule_id: rule.id,
          label: rule.label,
          passed: ok,
          reason: ok ? `命中必含关键词「${kw}」` : `未命中必含关键词「${kw}」`,
        });
        break;
      }
    }
  }

  return alerts;
}

function extractTitleTokens(str: string): string[] {
  const dict = [
    '制造', '生产', '工程', '工艺', '研发', '品质', '质量', '设备', '自动化', '测试', '采购', '计划', '成本', '会计',
    'CAM', 'MI', 'DFM', '压合', '电镀', '钻孔', '阻焊', '防焊', '图形', '干膜', '成型', '高速', 'HDI', 'FPC', 'IC载板',
    'IQC', 'IPQC', 'FQC', 'QA', 'QE', 'SQE', 'DQE', 'NPI', 'PE', 'ME', 'IE',
    '工程师', '主管', '课长', '经理', '总监',
  ];
  const lower = str.toLowerCase();
  return dict.filter((d) => lower.includes(d.toLowerCase()));
}
