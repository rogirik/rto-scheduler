import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../../../services/supabase';
import { generateAllEventsForInstance } from '../../../utils/scheduler';
import type { SavedSession } from '../../../utils/scheduler';
import {
  Upload,
  FileSpreadsheet,
  X,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ArrowRight
} from 'lucide-react';

interface ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: () => void;
}

interface ParsedQualification {
  code: string;
  name: string;
}

interface ParsedUnit {
  code: string;
  name: string;
  hours: number;
  linkedQuals: string[];
}

interface ParsedCohort {
  cohortCode: string;
  qualCode: string;
  deliveryMode: string;
  state: string;
  schedulingMode: 'consecutive' | 'flexible';
  startDate: string;
  days: number[];
  startTime: string;
  hoursPerSession: number;
  venue: string;
}

interface PreviewData {
  qualifications: ParsedQualification[];
  units: ParsedUnit[];
  cohorts: ParsedCohort[];
  warnings: string[];
  errors: string[];
}

const DAY_MAP: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6
};

// Helper: Convert "Mon,Tue,Wed" or numeric values to [1, 2, 3] for scheduler.ts
const parseAllowedDays = (val: any): number[] => {
  if (!val) return [1, 2, 3, 4, 5];
  const parts = String(val)
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);

  const nums = parts
    .map((p) => {
      if (/^[0-6]$/.test(p)) return Number(p);
      return DAY_MAP[p.toLowerCase().slice(0, 3)];
    })
    .filter((n): n is number => n !== undefined);

  return nums.length > 0 ? Array.from(new Set(nums)) : [1, 2, 3, 4, 5];
};

// Helper: Convert Excel serial date or JS Date to YYYY-MM-DD
const parseExcelDate = (val: any): string => {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number') {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${m}-${d}`;
    }
  }
  return String(val).trim();
};

// Helper: Convert Excel fractional time (e.g. 0.375) or string to HH:MM
const parseExcelTime = (val: any): string => {
  if (val === undefined || val === null || val === '') return '09:00';
  if (typeof val === 'number') {
    const totalMinutes = Math.round(val * 24 * 60);
    const hours = Math.floor(totalMinutes / 60) % 24;
    const mins = totalMinutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }
  return String(val).trim();
};

// Helper: Filter and normalise academic years for a given state (matches ScheduleCourseForm)
const getFilteredAndNormalisedYears = (rawYears: any[], targetState: string) => {
  const cleanState = (targetState || 'VIC').toUpperCase();

  return (rawYears || [])
    .filter((y) => {
      const s = (y.state || '').toString().toUpperCase();
      if (s === 'NATIONAL' || s === 'ALL' || s === cleanState) return true;
      if (y.id && String(y.id).toUpperCase().includes(`-${cleanState}`)) return true;
      if (!s && !String(y.id).includes('-')) return true;
      return false;
    })
    .map((y) => {
      let t = y.terms;
      while (typeof t === 'string') {
        try {
          t = JSON.parse(t);
        } catch (e) {
          break;
        }
      }
      let h = y.holidays;
      while (typeof h === 'string') {
        try {
          h = JSON.parse(h);
        } catch (e) {
          break;
        }
      }

      const terms = (Array.isArray(t) ? t : []).map((term: any) => ({
        ...term,
        start_date: term.start_date || term.start,
        end_date: term.end_date || term.end,
        start: term.start || term.start_date,
        end: term.end || term.end_date,
        state: cleanState
      }));

      const holidays = (Array.isArray(h) ? h : []).map((hol: any) => ({
        ...hol,
        date: hol.date || hol.start || hol.start_date,
        state: cleanState
      }));

      return {
        ...y,
        terms,
        holidays,
        id: parseInt(String(y.id).split('-')[0], 10)
      };
    });
};

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete
}) => {
  const [fileName, setFileName] = useState<string>('');
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState(false);
  const [scheduledSessionsCount, setScheduledSessionsCount] = useState(0);

  if (!isOpen) return null;

  const resetState = () => {
    setFileName('');
    setPreview(null);
    setImporting(false);
    setImportStatus('');
    setImportError(null);
    setImportSuccess(false);
    setScheduledSessionsCount(0);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    resetState();
    setFileName(file.name);

    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array', cellDates: true });

      const errors: string[] = [];
      const warnings: string[] = [];

      // 1. Verify required tabs
      const requiredTabs = ['Qualifications', 'Units', 'Cohorts'];
      for (const tab of requiredTabs) {
        if (!workbook.SheetNames.includes(tab)) {
          errors.push(`Missing required tab: "${tab}"`);
        }
      }

      if (errors.length > 0) {
        setPreview({ qualifications: [], units: [], cohorts: [], warnings, errors });
        return;
      }

      // 2. Parse Tab 1: Qualifications
      const rawQuals = XLSX.utils.sheet_to_json<Record<string, any>>(
        workbook.Sheets['Qualifications'],
        { defval: '' }
      );
      const qualifications: ParsedQualification[] = [];
      const qualCodeSet = new Set<string>();

      rawQuals.forEach((row) => {
        const code = String(row['Qualification_Code'] || '').trim();
        const name = String(row['Qualification_Name'] || '').trim();
        if (!code && !name) return;
        if (!code || !name) {
          warnings.push(`Skipped incomplete qualification row: "${code || name}"`);
          return;
        }
        if (qualCodeSet.has(code)) {
          warnings.push(`Duplicate Qualification_Code ignored: ${code}`);
          return;
        }
        qualCodeSet.add(code);
        qualifications.push({ code, name });
      });

      // 3. Parse Tab 2: Units (dynamically scans Linked_Qual_1, 2, 3, 4...)
      const rawUnits = XLSX.utils.sheet_to_json<Record<string, any>>(
        workbook.Sheets['Units'],
        { defval: '' }
      );
      const units: ParsedUnit[] = [];
      const unitCodeSet = new Set<string>();

      rawUnits.forEach((row) => {
        const code = String(row['Unit_Code'] || '').trim();
        const name = String(row['Unit_Name'] || '').trim();
        const hours = Number(row['Unit_Hours']) || 0;

        if (!code && !name) return;
        if (!code) {
          warnings.push(`Skipped unit without Unit_Code: "${name}"`);
          return;
        }
        if (unitCodeSet.has(code)) {
          warnings.push(`Duplicate Unit_Code ignored: ${code}`);
          return;
        }

        const linkedQuals = Object.keys(row)
          .filter((k) => k.startsWith('Linked_Qual_'))
          .map((k) => String(row[k] || '').trim())
          .filter(Boolean);

        linkedQuals.forEach((qCode) => {
          if (!qualCodeSet.has(qCode)) {
            errors.push(`Unit "${code}" links to unknown Qualification_Code "${qCode}".`);
          }
        });

        if (linkedQuals.length === 0) {
          warnings.push(`Unit "${code}" is not linked to any qualification.`);
        }

        unitCodeSet.add(code);
        units.push({
          code,
          name: name || code,
          hours,
          linkedQuals: Array.from(new Set(linkedQuals))
        });
      });

      // 4. Parse Tab 3: Cohorts
      const rawCohorts = XLSX.utils.sheet_to_json<Record<string, any>>(
        workbook.Sheets['Cohorts'],
        { defval: '' }
      );
      const cohorts: ParsedCohort[] = [];

      rawCohorts.forEach((row) => {
        const cohortCode = String(row['Cohort_Code'] || '').trim();
        const qualCode = String(row['Qualification_Code'] || '').trim();
        if (!cohortCode && !qualCode) return;

        if (!cohortCode || !qualCode) {
          errors.push(`Cohort row missing Cohort_Code or Qualification_Code.`);
          return;
        }
        if (!qualCodeSet.has(qualCode)) {
          errors.push(`Cohort "${cohortCode}" references unknown Qualification_Code "${qualCode}".`);
          return;
        }

        const startDate = parseExcelDate(row['Start_Date']);
        if (!startDate) {
          warnings.push(`Cohort "${cohortCode}" has no Start_Date — it will be imported without scheduled sessions.`);
        }

        const rawSched = String(row['Scheduling_Mode'] || 'consecutive').trim().toLowerCase();
        const schedulingMode: 'consecutive' | 'flexible' =
          rawSched === 'flexible' ? 'flexible' : 'consecutive';

        cohorts.push({
          cohortCode,
          qualCode,
          deliveryMode: String(row['Delivery_Mode'] || 'On Campus').trim(),
          state: String(row['State'] || 'VIC').trim().toUpperCase(),
          schedulingMode,
          startDate,
          days: parseAllowedDays(row['Days']),
          startTime: parseExcelTime(row['Start_Time']),
          hoursPerSession: Number(row['Hours_Per_Session']) || 3,
          venue: String(row['Venue'] || '').trim()
        });
      });

      setPreview({ qualifications, units, cohorts, warnings, errors });
    } catch (err: any) {
      setImportError(err.message || 'Failed to read Excel file.');
    }
  };

  const handleRunImport = async () => {
    if (!preview || preview.errors.length > 0) return;

    setImporting(true);
    setImportError(null);

    try {
      // 0. Resolve current user, organization_id, and academic years
      setImportStatus('Checking permissions & loading term calendars...');
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You must be signed in to import data.');

      const [{ data: profile }, { data: rawAcademicYears }] = await Promise.all([
        supabase
          .from('user_profiles')
          .select('organization_id')
          .eq('id', user.id)
          .maybeSingle(),
        supabase.from('academic_years').select('*')
      ]);

      const orgId = profile?.organization_id || null;

      // ------------------------------------------------------------------
      // STAGE 1: Upsert / Match Units into `subjects`
      // ------------------------------------------------------------------
      setImportStatus(`Importing ${preview.units.length} units...`);
      const { data: existingSubjects } = await supabase
        .from('subjects')
        .select('id, name, hours');

      const unitCodeToId: Record<string, string> = {};
      const subjectsMap: Record<string, any> = {};

      (existingSubjects || []).forEach((s: any) => {
        subjectsMap[s.id] = s;
        if (s.name) {
          const leadingCode = s.name.trim().split(/\s+/)[0].toUpperCase();
          unitCodeToId[leadingCode] = s.id;
        }
      });

      for (const u of preview.units) {
        const key = u.code.toUpperCase();
        const fullName = u.name && u.name !== u.code ? `${u.code} ${u.name}` : u.code;

        if (unitCodeToId[key]) {
          const id = unitCodeToId[key];
          const { error: updErr } = await supabase
            .from('subjects')
            .update({ name: fullName, hours: u.hours })
            .eq('id', id);

          if (updErr) throw new Error(`Unit "${u.code}" update failed: ${updErr.message}`);
          subjectsMap[id] = { id, name: fullName, hours: u.hours };
        } else {
          const { data: inserted, error: subErr } = await supabase
            .from('subjects')
            .insert({
              name: fullName,
              hours: u.hours,
              status: 'active',
              is_online: false,
              organization_id: orgId,
              user_id: user.id
            })
            .select('id')
            .single();

          if (subErr) throw new Error(`Unit "${u.code}" insert failed: ${subErr.message}`);
          unitCodeToId[key] = inserted.id;
          subjectsMap[inserted.id] = { id: inserted.id, name: fullName, hours: u.hours };
        }
      }

      const allSubjectsForScheduler = Object.values(subjectsMap);

      // ------------------------------------------------------------------
      // STAGE 2: Upsert / Match Qualifications into `course_templates`
      // ------------------------------------------------------------------
      setImportStatus(`Importing ${preview.qualifications.length} qualifications...`);
      const { data: existingTemplates } = await supabase
        .from('course_templates')
        .select('id, code, name');

      const qualCodeToTemplate: Record<string, any> = {};

      for (const q of preview.qualifications) {
        // Collect linked unit IDs in top-to-bottom row order from Tab 2
        const sequencedSubjects = preview.units
          .filter((u) => u.linkedQuals.includes(q.code))
          .map((u) => unitCodeToId[u.code.toUpperCase()])
          .filter(Boolean);

        const existing = (existingTemplates || []).find(
          (t: any) =>
            (t.code && t.code.trim().toUpperCase() === q.code.toUpperCase()) ||
            t.name === q.name
        );

        if (existing) {
          const { error: updErr } = await supabase
            .from('course_templates')
            .update({
              code: q.code,
              name: q.name,
              sequenced_subjects: sequencedSubjects
            })
            .eq('id', existing.id);

          if (updErr) throw new Error(`Qualification "${q.code}" update failed: ${updErr.message}`);
          qualCodeToTemplate[q.code] = {
            id: existing.id,
            code: q.code,
            name: q.name,
            sequenced_subjects: sequencedSubjects
          };
        } else {
          const { data: inserted, error: tplErr } = await supabase
            .from('course_templates')
            .insert({
              code: q.code,
              name: q.name,
              sequenced_subjects: sequencedSubjects,
              organization_id: orgId,
              user_id: user.id
            })
            .select('id')
            .single();

          if (tplErr) throw new Error(`Qualification "${q.code}" insert failed: ${tplErr.message}`);
          qualCodeToTemplate[q.code] = {
            id: inserted.id,
            code: q.code,
            name: q.name,
            sequenced_subjects: sequencedSubjects
          };
        }
      }

      // ------------------------------------------------------------------
      // STAGE 3: Upsert Cohorts & Auto-Schedule into `course_instances`
      // ------------------------------------------------------------------
      setImportStatus(`Scheduling ${preview.cohorts.length} cohorts...`);
      const { data: existingInstances } = await supabase
        .from('course_instances')
        .select('id, name');

      const existingInstanceMap: Record<string, string> = {};
      (existingInstances || []).forEach((inst: any) => {
        if (inst.name) existingInstanceMap[inst.name.trim().toUpperCase()] = inst.id;
      });

      let totalSessionsCreated = 0;

      for (const c of preview.cohorts) {
        const template = qualCodeToTemplate[c.qualCode];
        if (!template) continue;

        const subjectRules: Record<string, any> = {
          _additional_dates: [],
          _excluded_dates: []
        };
        if (c.venue) {
          subjectRules._location_name = c.venue;
          subjectRules._default_venue = c.venue;
        }

        const existingId = existingInstanceMap[c.cohortCode.toUpperCase()];

        // Generate exact scheduled_sessions using the cohort's state calendar
        let serializedSessions: SavedSession[] | null = null;
        if (c.startDate) {
          const stateYears = getFilteredAndNormalisedYears(rawAcademicYears || [], c.state);
          const tempInstance = {
            id: existingId || `import-${c.cohortCode}`,
            name: c.cohortCode,
            template_id: template.id,
            start_date: c.startDate,
            start_time: c.startTime,
            hours_per_day: c.hoursPerSession,
            allowed_days: c.days,
            delivery_mode: c.deliveryMode,
            state: c.state,
            scheduling_mode: c.schedulingMode,
            subject_rules: subjectRules,
            scheduled_sessions: null
          };

          const generatedEvents = generateAllEventsForInstance(
            tempInstance as any,
            stateYears,
            template,
            allSubjectsForScheduler,
            [],
            [],
            { forceRecalculate: true }
          ).sort((a, b) => a.start.getTime() - b.start.getTime());

          if (generatedEvents.length > 0) {
            serializedSessions = generatedEvents.map((ev) => ({
              subjectId: ev.subjectId,
              start: ev.start.toISOString(),
              end: ev.end.toISOString(),
              summary: ev.summary,
              hours: ev.hours
            }));
            totalSessionsCreated += serializedSessions.length;
          }
        }

        const payload = {
          name: c.cohortCode,
          template_id: template.id,
          start_date: c.startDate || null,
          start_time: c.startTime,
          hours_per_day: c.hoursPerSession,
          allowed_days: c.days,
          delivery_mode: c.deliveryMode,
          state: c.state,
          scheduling_mode: c.schedulingMode,
          subject_rules: subjectRules,
          scheduled_sessions: serializedSessions,
          status: 'active'
        };

        if (existingId) {
          const { error: updErr } = await supabase
            .from('course_instances')
            .update(payload)
            .eq('id', existingId);

          if (updErr) throw new Error(`Cohort "${c.cohortCode}" update failed: ${updErr.message}`);
        } else {
          const { error: instErr } = await supabase
            .from('course_instances')
            .insert({
              ...payload,
              additional_dates: [],
              excluded_dates: [],
              assignments: {},
              break_minutes: 30,
              organization_id: orgId,
              user_id: user.id
            });

          if (instErr) throw new Error(`Cohort "${c.cohortCode}" insert failed: ${instErr.message}`);
        }
      }

      setScheduledSessionsCount(totalSessionsCreated);
      setImportSuccess(true);
      setImportStatus('Import complete!');
      onImportComplete();
    } catch (err: any) {
      console.error('Excel import failed:', err);
      setImportError(err.message || 'An unexpected error occurred during import.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-100 text-blue-600 rounded-xl">
              <FileSpreadsheet size={22} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800">Import Timetable from Excel</h2>
              <p className="text-xs text-slate-500">Upload the 3-tab relational template (.xlsx)</p>
            </div>
          </div>
          <button
            onClick={handleClose}
            disabled={importing}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {importSuccess ? (
            <div className="py-10 text-center space-y-3">
              <CheckCircle2 size={48} className="text-emerald-500 mx-auto" />
              <h3 className="text-xl font-bold text-slate-800">Import &amp; Scheduling Successful</h3>
              <p className="text-sm text-slate-500">
                Loaded {preview?.qualifications.length} qualifications, {preview?.units.length} units, and {preview?.cohorts.length} cohorts ({scheduledSessionsCount} scheduled sessions locked in).
              </p>
              <button
                onClick={handleClose}
                className="mt-4 px-6 py-2.5 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-colors"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* File Dropzone */}
              <label className="block border-2 border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/40 rounded-2xl p-8 text-center cursor-pointer transition-all">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleFileChange}
                  disabled={importing}
                  className="hidden"
                />
                <Upload size={32} className="mx-auto text-slate-400 mb-3" />
                <p className="text-sm font-bold text-slate-700">
                  {fileName ? fileName : 'Click to choose your .xlsx template'}
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Requires tabs: Qualifications, Units, Cohorts
                </p>
              </label>

              {/* Import Error Banner */}
              {importError && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-start gap-3">
                  <AlertTriangle size={18} className="shrink-0 mt-0.5 text-red-500" />
                  <div>
                    <p className="font-bold">Import Stopped</p>
                    <p className="mt-0.5">{importError}</p>
                  </div>
                </div>
              )}

              {/* Pre-flight Preview */}
              {preview && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-center">
                      <div className="text-2xl font-extrabold text-blue-700">{preview.qualifications.length}</div>
                      <div className="text-xs font-bold text-slate-500 uppercase mt-1">Qualifications</div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-center">
                      <div className="text-2xl font-extrabold text-blue-700">{preview.units.length}</div>
                      <div className="text-xs font-bold text-slate-500 uppercase mt-1">Unique Units</div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-center">
                      <div className="text-2xl font-extrabold text-blue-700">{preview.cohorts.length}</div>
                      <div className="text-xs font-bold text-slate-500 uppercase mt-1">Cohorts</div>
                    </div>
                  </div>

                  {/* Blocking Errors */}
                  {preview.errors.length > 0 && (
                    <div className="p-4 bg-red-50 border border-red-200 rounded-xl space-y-1.5">
                      <p className="text-xs font-bold text-red-800 uppercase tracking-wider flex items-center gap-1.5">
                        <AlertTriangle size={14} /> Fix these errors before importing ({preview.errors.length})
                      </p>
                      <ul className="text-xs text-red-700 list-disc pl-5 space-y-1 max-h-32 overflow-y-auto">
                        {preview.errors.map((err, i) => <li key={i}>{err}</li>)}
                      </ul>
                    </div>
                  )}

                  {/* Non-blocking Warnings */}
                  {preview.warnings.length > 0 && (
                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-1.5">
                      <p className="text-xs font-bold text-amber-800 uppercase tracking-wider">
                        Warnings ({preview.warnings.length})
                      </p>
                      <ul className="text-xs text-amber-700 list-disc pl-5 space-y-1 max-h-28 overflow-y-auto">
                        {preview.warnings.map((w, i) => <li key={i}>{w}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!importSuccess && (
          <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {importing ? importStatus : 'No changes are written until you click Import.'}
            </span>
            <div className="flex items-center gap-3">
              <button
                onClick={handleClose}
                disabled={importing}
                className="px-4 py-2 text-sm font-bold text-slate-500 hover:text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={handleRunImport}
                disabled={!preview || preview.errors.length > 0 || importing}
                className="px-5 py-2.5 bg-blue-600 text-white text-sm font-bold rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2 transition-all shadow-sm"
              >
                {importing ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Importing...
                  </>
                ) : (
                  <>
                    Run Import <ArrowRight size={16} />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
