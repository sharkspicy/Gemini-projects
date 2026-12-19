// X-TOOLS × PCB人才网 简历详情页（Layui iframe）被动感知脚本
// 仅读取当前已打开页面的 DOM，不发送任何额外网络请求，绝不自动点击「查看联系方式」

(function () {
  const isResumeDetailUrl =
    location.search.includes('act=resumeInfo') ||
    location.search.includes('c=hr') ||
    Boolean(document.querySelector('.hr_resumebox'));

  if (!isResumeDetailUrl) return;

  function cleanText(el) {
    return (el?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function extractEid() {
    const params = new URLSearchParams(location.search);
    const qEid = params.get('eid') || params.get('id');
    if (qEid) return qEid.trim();
    const input = document.querySelector('input#eid[name="eid"]');
    return input ? String(input.value || '').trim() : '';
  }

  function extractResumePayload() {
    const root = document.querySelector('.hr_resumebox');
    if (!root) return null;

    const eid = extractEid();
    const name = cleanText(root.querySelector('.hr_resume_tr .hr_resume_username'));
    const isFemale = Boolean(root.querySelector('i.resume_xbnv'));
    const isMale = Boolean(root.querySelector('i.resume_xbn')) && !isFemale;
    const gender = isFemale ? '女' : isMale ? '男' : '';

    // 基本信息行：如 "28岁 · 4-5年 · 本科 · 现居惠州"
    const infoLine = cleanText(root.querySelector('.hr_resume_tr > .hr_resume_info'));
    let age = null;
    let workYears = null;
    let educationLevel = '';
    let currentCity = '';

    const ageMatch = infoLine.match(/(\d{2})\s*岁/);
    if (ageMatch) age = Number(ageMatch[1]);

    const expMatch = infoLine.match(/(\d+(?:\.\d+)?)\s*(?:[-~]\s*(\d+(?:\.\d+)?))?\s*年/);
    if (expMatch) {
      workYears = expMatch[2]
        ? Number(((Number(expMatch[1]) + Number(expMatch[2])) / 2).toFixed(1))
        : Number(expMatch[1]);
    }

    const eduMatch = infoLine.match(/(博士|硕士|本科|大专|专科|中专|高中)/);
    if (eduMatch) educationLevel = eduMatch[1];

    const cityMatch = infoLine.match(/现居\s*([^\s·|]+)/);
    if (cityMatch) currentCity = cityMatch[1];

    // 求职意向
    let targetPosition = '';
    let expectedSalaryText = '';
    let targetCity = '';
    let jobStatus = '';

    const yxRows = root.querySelectorAll('.yun_newedition_yxnew .yun_newedition_yxlist');
    yxRows.forEach((row) => {
      const label = cleanText(row.querySelector('.yun_newedition_yx_name'));
      const jobVal = cleanText(row.querySelector('.yun_newedition_yx_job'));
      const val = cleanText(row.querySelector('.yun_newedition_yxn')) || jobVal;
      if (label.includes('意向职位') || label.includes('期望职位') || jobVal) {
        if (!targetPosition) targetPosition = jobVal || val;
      } else if (label.includes('期望薪资') || label.includes('薪资')) {
        expectedSalaryText = val;
      } else if (label.includes('工作地点') || label.includes('期望城市') || label.includes('意向城市')) {
        targetCity = val;
      } else if (label.includes('求职状态') || label.includes('到岗')) {
        jobStatus = val;
      }
    });

    // 联系方式状态检测（已显示电话直接提取；未显示绝不自动点击）
    const telBox = root.querySelector('.usernew_tel');
    let phone = '';
    let contactUnlocked = false;
    let hasUnlockButton = false;

    if (telBox) {
      const phoneEl = telBox.querySelector('.usernew_teltit_haom');
      const phoneText = cleanText(phoneEl);
      const phoneMatch = phoneText.match(/1[3-9]\d{9}/);
      if (phoneMatch) {
        phone = phoneMatch[0];
        contactUnlocked = true;
      }
      hasUnlockButton = Boolean(telBox.querySelector('.usernew_tellook'));
    }

    // 工作经历与教育经历
    const workExperience = [];
    let school = '';
    let major = '';

    const sections = root.querySelectorAll('.yun_newedition_exhibition');
    sections.forEach((sec) => {
      const title = cleanText(sec.querySelector('.hr_resume_tit_name'));
      if (title.includes('工作经历')) {
        sec.querySelectorAll('ul.hr_resume_list > li').forEach((li) => {
          const titleEl = li.querySelector('.yun_newedition_jobname');
          const role = cleanText(li.querySelector('.yun_newedition_job_zw'));
          let company = cleanText(titleEl);
          if (role && company.endsWith(role)) {
            company = company.slice(0, company.length - role.length).trim();
          }
          const liText = li.innerText || '';
          const periodMatch = liText.match(/工作时间[：:]\s*([^\n]+)/);
          let startDate = '';
          let endDate = '';
          if (periodMatch) {
            const parts = periodMatch[1].split(/[-~至到]+/).map((s) => s.trim()).filter(Boolean);
            startDate = parts[0] || '';
            endDate = parts[1] || '至今';
          }
          const summary = cleanText(li.querySelector('.cont_hh')).replace(/^工作职责[：:]\s*/, '');
          if (company || role) {
            workExperience.push({
              company: company || '未知公司',
              title: role,
              start_date: startDate,
              end_date: endDate,
              summary: summary.slice(0, 600),
            });
          }
        });
      } else if (title.includes('教育经历')) {
        const firstEdu = sec.querySelector('ul.hr_resume_list > li');
        if (firstEdu) {
          const deg = cleanText(firstEdu.querySelector('.yun_newedition_job_zw'));
          let sch = cleanText(firstEdu.querySelector('.yun_newedition_jobname'));
          if (deg && sch.endsWith(deg)) sch = sch.slice(0, sch.length - deg.length).trim();
          if (sch) school = sch;
          if (deg && !educationLevel) educationLevel = deg;
          const majorMatch = (firstEdu.innerText || '').match(/主修专业[：:]\s*([^\n]+)/);
          if (majorMatch) major = majorMatch[1].trim();
        }
      }
    });

    const rawText = (root.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 15000);

    return {
      external_resume_id: eid,
      source_url: location.href,
      name,
      phone,
      contact_unlocked: contactUnlocked,
      has_unlock_button: hasUnlockButton,
      raw_text: rawText,
      overrides: {
        name,
        gender,
        age,
        phone,
        education_level: educationLevel,
        work_years: workYears,
        current_city: currentCity,
        target_city: targetCity,
        target_position: targetPosition,
        expected_salary_text: expectedSalaryText,
        job_status: jobStatus || undefined,
        school,
        major,
        work_experience: workExperience,
      },
    };
  }

  let lastSignature = '';

  function pushToBackground(force = false) {
    const payload = extractResumePayload();
    if (!payload) return;
    const sig = `${payload.external_resume_id}|${payload.name}|${payload.phone}|${payload.contact_unlocked}|${payload.raw_text.length}`;
    if (!force && sig === lastSignature) return;
    lastSignature = sig;

    chrome.runtime.sendMessage({
      type: 'SET_ACTIVE_RESUME',
      payload,
    }).catch(() => {});
  }

  // 初次加载推送一次
  setTimeout(() => pushToBackground(true), 250);

  // 被动监听联系方式区域变化：当用户手动点击「查看联系方式」后自动捕获明文手机号
  const observer = new MutationObserver(() => {
    pushToBackground(false);
  });

  const targetNode = document.querySelector('.usernew_tel') || document.querySelector('.hr_resumebox') || document.body;
  if (targetNode) {
    observer.observe(targetNode, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
})();
