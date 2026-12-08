import * as XLSX from 'xlsx';

export const downloadImportTemplate = () => {
  const wb = XLSX.utils.book_new();

  // =========================================================================
  // TAB 1: Qualifications
  // =========================================================================
  const qualRows: any[][] = [
    ['Qualification_Code', 'Qualification_Name', 'Linked_Units_Count', 'Total_Qual_Hours'],
    ['22603VIC', 'Certificate IV in Cyber Security']
  ];

  const wsQuals = XLSX.utils.aoa_to_sheet(qualRows);

  // Keep live Excel formulas down to row 31 so new rows auto-calculate
  for (let r = 2; r <= 31; r++) {
    wsQuals[`C${r}`] = {
      t: 'n',
      f: `IF(A${r}="","",COUNTIF(Units!$D$2:$F$500,A${r}))`
    };
    wsQuals[`D${r}`] = {
      t: 'n',
      f: `IF(A${r}="","",SUMIF(Units!$D$2:$D$500,A${r},Units!$C$2:$C$500)+SUMIF(Units!$E$2:$E$500,A${r},Units!$C$2:$C$500)+SUMIF(Units!$F$2:$F$500,A${r},Units!$C$2:$C$500))`
    };
  }
  wsQuals['!ref'] = 'A1:D31';
  wsQuals['!cols'] = [{ wch: 22 }, { wch: 54 }, { wch: 20 }, { wch: 20 }];
  XLSX.utils.book_append_sheet(wb, wsQuals, 'Qualifications');

  // =========================================================================
  // TAB 2: Units
  // =========================================================================
  const unitRows: any[][] = [
    ['Unit_Code', 'Unit_Name', 'Unit_Hours', 'Linked_Qual_1', 'Linked_Qual_2', 'Linked_Qual_3'],
    ['ICTCLD401', 'Configure cloud services', 21, '22603VIC', '', '']
  ];

  const wsUnits = XLSX.utils.aoa_to_sheet(unitRows);
  wsUnits['!cols'] = [
    { wch: 16 },
    { wch: 56 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 }
  ];
  XLSX.utils.book_append_sheet(wb, wsUnits, 'Units');

  // =========================================================================
  // TAB 3: Cohorts
  // =========================================================================
  const cohortRows: any[][] = [
    [
      'Cohort_Code',
      'Qualification_Code',
      'Delivery_Mode',
      'State',
      'Scheduling_Mode',
      'Start_Date',
      'Days',
      'Start_Time',
      'Hours_Per_Session',
      'Venue',
      'Total_Qual_Hours',
      'Est_Sessions'
    ],
    ['CS423-FEB27-C1', '22603VIC', 'On Campus', 'VIC', 'consecutive', '2027-02-08', 'Mon,Tue,Wed', '09:00', 3, 'B10.145']
  ];

  const wsCohorts = XLSX.utils.aoa_to_sheet(cohortRows);

  // Keep live Excel formulas down to row 27 for Total_Qual_Hours and Est_Sessions
  for (let r = 2; r <= 27; r++) {
    wsCohorts[`K${r}`] = {
      t: 'n',
      f: `IF(B${r}="","",SUMIF(Qualifications!$A$2:$A$100,B${r},Qualifications!$D$2:$D$100))`
    };
    wsCohorts[`L${r}`] = {
      t: 'n',
      f: `IF(AND(ISNUMBER(K${r}),ISNUMBER(I${r}),I${r}>0),ROUNDUP(K${r}/I${r},0),"")`
    };
  }
  wsCohorts['!ref'] = 'A1:L27';
  wsCohorts['!cols'] = [
    { wch: 18 },
    { wch: 20 },
    { wch: 15 },
    { wch: 10 },
    { wch: 17 },
    { wch: 14 },
    { wch: 16 },
    { wch: 12 },
    { wch: 17 },
    { wch: 15 },
    { wch: 17 },
    { wch: 14 }
  ];
  XLSX.utils.book_append_sheet(wb, wsCohorts, 'Cohorts');

  // =========================================================================
  // TAB 4: Summary_&_Guide
  // =========================================================================
  const guideRows: any[][] = [
    ['RTO Scheduler Import — 3-Tab Relational Template'],
    ['Tab 1: Qualifications  |  Tab 2: Units (with 3 Qualification dropdown links)  |  Tab 3: Cohorts'],
    [],
    ['Live Import Health Check'],
    ['Qualifications Defined (Tab 1)', null],
    ['Unique Units Defined (Tab 2)', null],
    ['Unlinked Units (Warning if > 0)', null],
    ['Cohorts Scheduled (Tab 3)', null],
    ['Combined Cohort Delivery Hours', null],
    ['Combined Estimated Sessions', null],
    [],
    [],
    ['How to Fill & Import'],
    ['1. Tab 1 (Qualifications): Enter each Qualification_Code and Qualification_Name once.'],
    ['2. Tab 2 (Units): List each unit once with its hours, then pick up to 3 qualifications in Linked_Qual_1–3.'],
    ['   • Units appear in each qualification in the top-to-bottom row order listed on Tab 2.'],
    ['3. Tab 3 (Cohorts): Add your intakes, selecting Qualification_Code from the dropdown.'],
    ['4. Grey italic columns (Counts, Total_Qual_Hours, Est_Sessions) are auto-calculated sanity checks.']
  ];

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['B5'] = { t: 'n', f: 'COUNTA(Qualifications!A2:A100)' };
  wsGuide['B6'] = { t: 'n', f: 'COUNTA(Units!A2:A500)' };
  wsGuide['B7'] = {
    t: 'n',
    f: 'COUNTIFS(Units!A2:A500,"<>",Units!D2:D500,"",Units!E2:E500,"",Units!F2:F500,"")'
  };
  wsGuide['B8'] = { t: 'n', f: 'COUNTA(Cohorts!A2:A200)' };
  wsGuide['B9'] = { t: 'n', f: 'SUM(Cohorts!K2:K200)' };
  wsGuide['B10'] = { t: 'n', f: 'SUM(Cohorts!L2:L200)' };

  wsGuide['!cols'] = [{ wch: 38 }, { wch: 16 }, { wch: 4 }, { wch: 22 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Summary_&_Guide');

  // Trigger instant client-side download
  XLSX.writeFile(wb, 'RTO_Import_3Tab_Relational_Template-v2.xlsx');
};
