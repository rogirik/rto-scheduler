import React, { useState, useEffect, useMemo } from 'react';
import { ApiService } from '../../../services/api';
import { supabase } from '../../../services/supabase';
import { generateAllEventsForInstance } from '../../../utils/scheduler';
import type { SavedSession } from '../../../utils/scheduler';
import {
  X,
  Loader2,
  Calendar as CalIcon,
  Trash2,
  Plus,
  AlertCircle,
  RotateCcw,
  LayoutTemplate,
  Layers,
  AlertTriangle,
  CalendarOff,
  Flag,
  Download,
  MapPin,
  Clock,
  CheckCircle2
} from 'lucide-react';
import type { CourseInstance, Course, Subject, AcademicYear } from '../../../services/api';

interface ScheduleCourseFormProps {
  initialData?: CourseInstance | null;
  onClose: () => void;
  onSuccess: () => void;
}

const DAYS_MAP = [
  { id: 0, label: 'Sun', short: 'S' },
  { id: 1, label: 'Mon', short: 'M' },
  { id: 2, label: 'Tue', short: 'T' },
  { id: 3, label: 'Wed', short: 'W' },
  { id: 4, label: 'Thu', short: 'T' },
  { id: 5, label: 'Fri', short: 'F' },
  { id: 6, label: 'Sat', short: 'S' }
];

const getLocalIsoString = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const formatTimeHHMM = (date: Date) => {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
};

const getFilteredAndNormalizedYears = (rawYears: any[], targetState: string) => {
  const cleanState = (targetState || 'VIC').toUpperCase();

  return rawYears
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

export const ScheduleCourseForm = ({ initialData, onClose, onSuccess }: ScheduleCourseFormProps) => {
  const [loading, setLoading] = useState(false);
  const [calculating, setCalculating] = useState(false);

  const [templates, setTemplates] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [rawAcademicYears, setRawAcademicYears] = useState<AcademicYear[]>([]);
  const [generatedEvents, setGeneratedEvents] = useState<any[]>([]);

  const [formData, setFormData] = useState({
    name: '',
    template_id: '',
    start_date: '',
    start_time: '09:00',
    hours_per_day: 6,
    delivery_mode: 'Blended',
    location_name: '',
    state: 'VIC',
    scheduling_mode: 'consecutive' as 'consecutive' | 'flexible',
    allowed_days: [1, 2, 3, 4, 5],
    subject_rules: {} as Record<string, any>,
    additional_dates: [] as string[],
    excluded_dates: [] as string[]
  });

  const [newAddDate, setNewAddDate] = useState('');

  useEffect(() => {
    const fetchDependencies = async () => {
      const [tRes, sRes, yRes, settingsRes] = await Promise.all([
        ApiService.getAll<Course>('course_templates'),
        ApiService.getSubjects(),
        ApiService.getAll<AcademicYear>('academic_years'),
        ApiService.getSettings().catch(() => null)
      ]);
      setTemplates(tRes || []);
      setSubjects(sRes || []);
      setRawAcademicYears(yRes || []);

      if (initialData) {
        let rules = (initialData as any).subject_rules || {};
        if (typeof rules === 'string') {
          try {
            rules = JSON.parse(rules);
          } catch (e) {
            rules = {};
          }
        }

        const extractedLocation = rules._location_name || rules._default_venue || '';
        const hasRulesAdd = Array.isArray(rules._additional_dates);
        const hasRulesEx = Array.isArray(rules._excluded_dates);

        const initialAdd = hasRulesAdd
          ? rules._additional_dates
          : Array.isArray((initialData as any).additional_dates)
          ? (initialData as any).additional_dates
          : [];
        const initialEx = hasRulesEx
          ? rules._excluded_dates
          : Array.isArray((initialData as any).excluded_dates)
          ? (initialData as any).excluded_dates
          : [];

        setFormData({
          name: initialData.name || '',
          template_id: initialData.template_id || '',
          start_date: initialData.start_date || '',
          start_time: initialData.start_time || '09:00',
          hours_per_day: initialData.hours_per_day || 6,
          delivery_mode: initialData.delivery_mode || 'Blended',
          location_name: extractedLocation,
          state: (initialData as any).state || settingsRes?.state || 'VIC',
          scheduling_mode: (initialData as any).scheduling_mode || 'consecutive',
          allowed_days: initialData.allowed_days || [1, 2, 3, 4, 5],
          subject_rules: rules,
          additional_dates: initialAdd,
          excluded_dates: initialEx
        });
      } else if (settingsRes?.state) {
        setFormData((prev) => ({ ...prev, state: settingsRes.state }));
      }
    };
    fetchDependencies();
  }, [initialData]);

  const filteredAcademicYears = useMemo(() => {
    return getFilteredAndNormalizedYears(rawAcademicYears, formData.state);
  }, [rawAcademicYears, formData.state]);

  // Shared calculation helper so live preview and database save produce identical sessions
  const computeLiveEvents = () => {
    if (!formData.template_id || !formData.start_date) return [];
    const selectedTemplate = templates.find((t) => t.id === formData.template_id);
    const mockInstance = {
      ...formData,
      id: 'preview',
      scheduled_sessions: null,
      subject_rules: {
        ...(typeof formData.subject_rules === 'object' && formData.subject_rules !== null
          ? formData.subject_rules
          : {}),
        _additional_dates: formData.additional_dates,
        _excluded_dates: formData.excluded_dates
      }
    } as unknown as CourseInstance;

    const mockOverrides = [
      ...formData.additional_dates.map((d) => ({
        instance_id: 'preview',
        override_date: d,
        action_type: 'add'
      })),
      ...formData.excluded_dates.map((d) => ({
        instance_id: 'preview',
        override_date: d,
        action_type: 'remove'
      }))
    ];

    const events = generateAllEventsForInstance(
      mockInstance as any,
      filteredAcademicYears,
      selectedTemplate,
      subjects,
      [],
      mockOverrides,
      { forceRecalculate: true }
    );
    return events.sort((a, b) => a.start.getTime() - b.start.getTime());
  };

  useEffect(() => {
    if (!formData.template_id || !formData.start_date) {
      setGeneratedEvents([]);
      return;
    }
    setCalculating(true);

    const timer = setTimeout(() => {
      setGeneratedEvents(computeLiveEvents());
      setCalculating(false);
    }, 300);

    return () => clearTimeout(timer);
  }, [
    formData,
    templates,
    subjects,
    filteredAcademicYears,
    formData.scheduling_mode,
    formData.subject_rules,
    formData.additional_dates,
    formData.excluded_dates
  ]);

  const timeline = useMemo(() => {
    if (generatedEvents.length === 0) return [];

    const merged = generatedEvents.map((e) => ({ ...e, type: 'class' }));

    const firstDate = new Date(formData.start_date);
    firstDate.setHours(0, 0, 0, 0);
    const lastDate = new Date(generatedEvents[generatedEvents.length - 1].start);
    lastDate.setHours(23, 59, 59, 999);

    const timelineInjections: any[] = [];

    filteredAcademicYears.forEach((y: any) => {
      y.terms.forEach((t: any) => {
        const tStart = new Date(t.start_date || t.start);
        if (
          !isNaN(tStart.getTime()) &&
          tStart.getTime() >= firstDate.getTime() &&
          tStart.getTime() <= lastDate.getTime()
        ) {
          timelineInjections.push({
            type: 'term_marker',
            start: tStart,
            summary: t.name || 'Term Start'
          });
        }
      });

      y.holidays.forEach((h: any) => {
        const hDate = new Date(h.date || h.start || h.start_date);
        if (
          !isNaN(hDate.getTime()) &&
          hDate.getTime() >= firstDate.getTime() &&
          hDate.getTime() <= lastDate.getTime()
        ) {
          timelineInjections.push({
            type: 'holiday',
            start: hDate,
            summary: h.name || 'Holiday / Break'
          });
        }
      });
    });

    formData.excluded_dates.forEach((dStr) => {
      const dDate = new Date(dStr);
      dDate.setHours(12, 0, 0, 0);
      if (dDate.getTime() >= firstDate.getTime() && dDate.getTime() <= lastDate.getTime()) {
        const isDuplicate = timelineInjections.some(
          (kh) => getLocalIsoString(kh.start) === getLocalIsoString(dDate)
        );
        if (!isDuplicate) {
          timelineInjections.push({
            type: 'manual_skip',
            start: dDate,
            summary: 'Manually Skipped Date'
          });
        }
      }
    });

    return [...merged, ...timelineInjections].sort((a, b) => {
      if (a.start.getTime() === b.start.getTime()) {
        if (a.type === 'term_marker') return -1;
        if (b.type === 'term_marker') return 1;
      }
      return a.start.getTime() - b.start.getTime();
    });
  }, [generatedEvents, filteredAcademicYears, formData.start_date, formData.excluded_dates]);

  const toggleGlobalDay = (dayId: number) => {
    setFormData((prev) => ({
      ...prev,
      allowed_days: prev.allowed_days.includes(dayId)
        ? prev.allowed_days.filter((d) => d !== dayId)
        : [...prev.allowed_days, dayId].sort()
    }));
  };

  const updateSubjectRule = (
    subjectId: string,
    field: 'start_date' | 'allowed_days' | 'start_time' | 'hours_per_day',
    value: any
  ) => {
    setFormData((prev) => {
      const currentRule = prev.subject_rules[subjectId] || {};
      const updatedRule = { ...currentRule, [field]: value };

      if (value === '' || value === undefined || value === null || Number.isNaN(value)) {
        delete updatedRule[field];
      }

      return {
        ...prev,
        subject_rules: {
          ...prev.subject_rules,
          [subjectId]: updatedRule
        }
      };
    });
  };

  const toggleSubjectDay = (subjectId: string, dayId: number) => {
    const currentRule = formData.subject_rules[subjectId] || {};
    const currentDays: number[] = Array.isArray(currentRule.allowed_days)
      ? currentRule.allowed_days
      : [];
    const newDays = currentDays.includes(dayId)
      ? currentDays.filter((d: number) => d !== dayId)
      : [...currentDays, dayId].sort();

    updateSubjectRule(subjectId, 'allowed_days', newDays);
  };

  const handleAddManualDate = () => {
    if (!newAddDate) return;
    if (!formData.additional_dates.includes(newAddDate)) {
      setFormData((prev) => ({
        ...prev,
        additional_dates: [...prev.additional_dates, newAddDate].sort()
      }));
    }
    setNewAddDate('');
  };

  const handleSkipDateFromList = (dateObj: Date) => {
    const dateStr = getLocalIsoString(dateObj);
    if (!formData.excluded_dates.includes(dateStr)) {
      setFormData((prev) => ({
        ...prev,
        excluded_dates: [...prev.excluded_dates, dateStr].sort()
      }));
    }
  };

  const removeOverrideDate = (type: 'add' | 'exclude', dateToRemove: string) => {
    setFormData((prev) => ({
      ...prev,
      additional_dates:
        type === 'add'
          ? prev.additional_dates.filter((d) => d !== dateToRemove)
          : prev.additional_dates,
      excluded_dates:
        type === 'exclude'
          ? prev.excluded_dates.filter((d) => d !== dateToRemove)
          : prev.excluded_dates
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const {
        data: { user }
      } = await supabase.auth.getUser();

      const finalRules = {
        ...(typeof formData.subject_rules === 'object' && formData.subject_rules !== null
          ? formData.subject_rules
          : {}),
        _location_name: formData.location_name,
        _additional_dates: formData.additional_dates,
        _excluded_dates: formData.excluded_dates
      };

      // Synchronously compute and persist the exact final session dates & times
      const finalEvents = computeLiveEvents();
      const serializedSessions: SavedSession[] = finalEvents.map((ev) => ({
        subjectId: ev.subjectId,
        start: ev.start.toISOString(),
        end: ev.end.toISOString(),
        summary: ev.summary,
        hours: ev.hours
      }));

      const payload = {
        name: formData.name,
        template_id: formData.template_id,
        start_date: formData.start_date,
        start_time: formData.start_time,
        hours_per_day: formData.hours_per_day,
        delivery_mode: formData.delivery_mode,
        state: formData.state,
        scheduling_mode: formData.scheduling_mode,
        allowed_days: formData.allowed_days,
        subject_rules: finalRules,
        scheduled_sessions: serializedSessions,
        status: initialData ? (initialData as any).status : 'active'
      };

      const instanceId = initialData?.id;

      if (initialData) {
        const { data, error } = await supabase
          .from('course_instances')
          .update(payload)
          .eq('id', instanceId)
          .select();
        if (error) throw error;
        if (!data || data.length === 0) {
          throw new Error(
            'Update blocked: 0 rows modified (check Supabase RLS policy on course_instances).'
          );
        }
      } else {
        const { error } = await supabase
          .from('course_instances')
          .insert([{ ...payload, user_id: user?.id }])
          .select()
          .single();
        if (error) throw error;
      }

      onSuccess();
    } catch (error: any) {
      console.error('Save Error:', error);
      alert(`Failed to save schedule: ${error.message || 'Database rejected the update.'}`);
    } finally {
      setLoading(false);
    }
  };

  const selectedTemplate = templates.find((t) => t.id === formData.template_id);
  const seqSubjects =
    (selectedTemplate as any)?.sequenced_subjects || (selectedTemplate as any)?.sequencedSubjects || [];

  let totalHours = 0;
  const resolvedSubjects = seqSubjects
    .map((subItem: any) => {
      const subId = typeof subItem === 'string' ? subItem : subItem.subjectId || subItem.id;
      const sub = subjects.find((s) => s.id === subId);
      if (sub && sub.hours) totalHours += sub.hours;
      else totalHours += 40;
      return sub;
    })
    .filter(Boolean);

  const unscheduledSubjects =
    formData.scheduling_mode === 'flexible'
      ? resolvedSubjects.filter((sub: any) => {
          const rule = formData.subject_rules[sub.id];
          return !Array.isArray(rule?.allowed_days) || rule.allowed_days.length === 0;
        })
      : [];

  const sessionsRequired = Math.ceil(totalHours / (formData.hours_per_day || 6));
  let estimatedCompletion = '';
  if (generatedEvents.length > 0) {
    estimatedCompletion = generatedEvents[generatedEvents.length - 1].start.toLocaleDateString('en-CA');
  }

  const overlappingEventIds = useMemo(() => {
    const clashIds = new Set<string>();
    const sorted = [...generatedEvents].sort((a, b) => a.start.getTime() - b.start.getTime());
    for (let i = 0; i < sorted.length - 1; i++) {
      const curr = sorted[i];
      const next = sorted[i + 1];
      if (next.start.getTime() < curr.end.getTime()) {
        clashIds.add(curr.id);
        clashIds.add(next.id);
      }
    }
    return clashIds;
  }, [generatedEvents]);

  const hasOverlaps = overlappingEventIds.size > 0;

  const unitTotalSessions: Record<string, number> = {};
  generatedEvents.forEach((ev) => {
    const key = ev.subjectId || ev.summary;
    unitTotalSessions[key] = (unitTotalSessions[key] || 0) + 1;
  });

  const handleDownloadSchedulePDF = () => {
    if (timeline.length === 0) return alert('Please generate a schedule first.');

    const printWin = window.open('', '', 'height=700,width=900');
    if (!printWin) return;

    let classCounterPrint = 1;
    const unitPrintCounter: Record<string, number> = {};
    const templateName = selectedTemplate?.name || 'Course Schedule';

    const rowsHtml = timeline
      .map((item) => {
        if (item.type === 'term_marker') {
          return `<tr class="term-row"><td colspan="4">🚩 ${item.summary} Begins</td></tr>`;
        }
        if (item.type === 'holiday' || item.type === 'manual_skip') {
          return `<tr class="holiday-row">
                    <td style="text-align: center;">-</td>
                    <td><strong>${item.start.toLocaleDateString('en-AU', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric'
                    })}</strong></td>
                    <td colspan="2">🌴 ${item.summary} (No Class)</td>
                  </tr>`;
        }

        const cNum = classCounterPrint++;
        const uKey = item.subjectId || item.summary;
        unitPrintCounter[uKey] = (unitPrintCounter[uKey] || 0) + 1;
        const uInst = unitPrintCounter[uKey];
        const uTotal = unitTotalSessions[uKey] || uInst;
        const timeStr = `${formatTimeHHMM(item.start)} - ${formatTimeHHMM(item.end)}`;

        return `<tr>
                  <td style="text-align: center; font-weight: bold; color: #64748b;">${cNum}</td>
                  <td><strong>${item.start.toLocaleDateString('en-AU', {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric'
                  })}</strong><br/><span style="font-size:12px;color:#64748b">${timeStr} (${item.hours} hrs)</span></td>
                  <td colspan="2"><span class="unit-badge">#${uInst}/${uTotal}</span> <strong>${item.summary}</strong></td>
                </tr>`;
      })
      .join('');

    printWin.document.write(`
      <html>
        <head>
          <title>${formData.name || 'Cohort'} - Schedule</title>
          <style>
            body { font-family: 'Segoe UI', Tahoma, sans-serif; padding: 24px; color: #1e293b; }
            h1 { font-size: 22px; margin-bottom: 4px; }
            .meta { font-size: 12px; color: #64748b; margin-bottom: 20px; line-height: 1.6; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th { background: #f1f5f9; padding: 8px 12px; text-align: left; border-bottom: 2px solid #cbd5e1; text-transform: uppercase; font-size: 11px; color: #475569; }
            td { padding: 8px 12px; border-bottom: 1px solid #e2e8f0; }
            tr.term-row td { background: #1e293b; color: white; font-weight: bold; text-transform: uppercase; font-size: 11px; padding: 6px 12px; }
            tr.holiday-row td { background: #fef3c7; color: #92400e; font-weight: 600; }
            .unit-badge { display: inline-block; background: #f3e8ff; color: #7e22ce; font-weight: bold; font-size: 10px; padding: 2px 6px; border-radius: 4px; margin-right: 6px; }
          </style>
        </head>
        <body>
          <h1>${formData.name || 'Cohort Schedule Preview'}</h1>
          <div class="meta">
            <strong>Template:</strong> ${templateName} &bull; 
            <strong>Mode:</strong> ${formData.delivery_mode} ${
      formData.location_name ? `&bull; <strong>Venue:</strong> ${formData.location_name}` : ''
    } &bull; 
            <strong>State:</strong> ${formData.state} &bull;
            <strong>Start Date:</strong> ${formData.start_date}
          </div>
          <table>
            <thead>
              <tr>
                <th style="width: 50px; text-align: center;">#</th>
                <th style="width: 180px;">Date & Time</th>
                <th colspan="2">Subject / Cluster</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
          <script>window.onload = function() { window.print(); }</script>
        </body>
      </html>
    `);
    printWin.document.close();
  };

  let classCounter = 1;
  const unitSessionCounter: Record<string, number> = {};

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-6xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
          <div>
            <h2 className="text-xl font-bold text-slate-800">
              {initialData ? 'Edit Cohort Schedule' : 'Schedule New Cohort'}
            </h2>
            <p className="text-xs text-slate-500 flex items-center gap-1 mt-1">
              <AlertCircle size={12} /> Select state, configure venue, and set any per-unit time overrides.
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X size={24} />
          </button>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          <div className="flex-1 overflow-y-auto p-6 border-r border-slate-100 space-y-8 custom-scrollbar">
            <form id="schedule-form" onSubmit={handleSubmit} className="space-y-8">
              <div className="space-y-4">
                <label className="block text-xs font-bold text-blue-600 uppercase mb-2 border-b border-slate-100 pb-2">
                  Core Settings
                </label>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      Qualification Template
                    </label>
                    <select
                      required
                      className="w-full border border-slate-300 p-2.5 rounded-lg bg-white"
                      value={formData.template_id}
                      onChange={(e) => setFormData({ ...formData, template_id: e.target.value })}
                    >
                      <option value="" disabled>
                        Select a Template...
                      </option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      Cohort Name
                    </label>
                    <input
                      required
                      className="w-full border border-slate-300 p-2.5 rounded-lg"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      placeholder="e.g. 256THU7"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      Cohort State
                    </label>
                    <select
                      className="w-full border border-slate-300 p-2.5 rounded-lg bg-white"
                      value={formData.state}
                      onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    >
                      <option value="VIC">Victoria (VIC)</option>
                      <option value="NSW">New South Wales (NSW)</option>
                      <option value="QLD">Queensland (QLD)</option>
                      <option value="WA">Western Australia (WA)</option>
                      <option value="SA">South Australia (SA)</option>
                      <option value="TAS">Tasmania (TAS)</option>
                      <option value="NT">Northern Territory (NT)</option>
                      <option value="ACT">Aust. Capital Territory (ACT)</option>
                      <option value="National">National / All</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      Delivery Mode
                    </label>
                    <select
                      className="w-full border border-slate-300 p-2.5 rounded-lg bg-white"
                      value={formData.delivery_mode}
                      onChange={(e) => setFormData({ ...formData, delivery_mode: e.target.value })}
                    >
                      <option value="Blended">Blended</option>
                      <option value="Online">Online</option>
                      <option value="On Campus">On Campus</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1 flex items-center gap-1">
                      <MapPin size={12} /> Venue / Room Name
                    </label>
                    <input
                      className="w-full border border-slate-300 p-2.5 rounded-lg bg-white"
                      value={formData.location_name}
                      onChange={(e) => setFormData({ ...formData, location_name: e.target.value })}
                      placeholder="e.g. Room 3B / Main Campus"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      Base Start Date
                    </label>
                    <input
                      required
                      type="date"
                      className="w-full border border-slate-300 p-2.5 rounded-lg bg-white"
                      value={formData.start_date}
                      onChange={(e) => setFormData({ ...formData, start_date: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 col-span-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">
                        Default Start Time
                      </label>
                      <input
                        required
                        type="time"
                        className="w-full border border-slate-300 p-2.5 rounded-lg bg-white"
                        value={formData.start_time}
                        onChange={(e) => setFormData({ ...formData, start_time: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">
                        Default Hrs / Day
                      </label>
                      <input
                        required
                        type="number"
                        step="0.5"
                        className="w-full border border-slate-300 p-2.5 rounded-lg"
                        value={formData.hours_per_day}
                        onChange={(e) =>
                          setFormData({ ...formData, hours_per_day: parseFloat(e.target.value) })
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <label className="block text-xs font-bold text-blue-600 uppercase mb-2 border-b border-slate-100 pb-2">
                  Scheduling Architecture
                </label>

                <div className="flex bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, scheduling_mode: 'consecutive' })}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-bold transition-all ${
                      formData.scheduling_mode === 'consecutive'
                        ? 'bg-white text-blue-700 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <LayoutTemplate size={16} /> Consecutive
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, scheduling_mode: 'flexible' })}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-bold transition-all ${
                      formData.scheduling_mode === 'flexible'
                        ? 'bg-white text-purple-700 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <Layers size={16} /> Flexible (Per Subject)
                  </button>
                </div>

                {formData.scheduling_mode === 'consecutive' && (
                  <div className="bg-blue-50/50 border border-blue-100 p-5 rounded-xl space-y-4 animate-in fade-in">
                    <p className="text-xs text-blue-700 font-medium">
                      Subjects run one after the other on these days. Optionally override the start time or session hours for any individual unit below.
                    </p>
                    <div>
                      <label className="block text-xs font-bold text-blue-900 mb-2">
                        Weekly Teaching Schedule
                      </label>
                      <div className="flex gap-2">
                        {DAYS_MAP.map((day) => (
                          <button
                            key={day.id}
                            type="button"
                            onClick={() => toggleGlobalDay(day.id)}
                            className={`flex-1 py-2 rounded-lg border font-bold text-sm transition-all ${
                              formData.allowed_days.includes(day.id)
                                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                                : 'bg-white text-slate-400 hover:border-blue-300 hover:text-blue-500'
                            }`}
                          >
                            {day.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {resolvedSubjects.length > 0 && (
                      <div className="pt-3 border-t border-blue-100 space-y-2">
                        <label className="block text-xs font-bold text-blue-900 flex items-center gap-1.5">
                          <Clock size={13} /> Per-Unit Time Overrides (Optional)
                        </label>
                        <div className="space-y-2 max-h-[220px] overflow-y-auto pr-2 custom-scrollbar">
                          {resolvedSubjects.map((sub: any) => {
                            const rule = formData.subject_rules[sub.id] || {};
                            return (
                              <div
                                key={sub.id}
                                className="bg-white border border-blue-100 p-2.5 rounded-lg flex items-center justify-between gap-3"
                              >
                                <div
                                  className="font-bold text-slate-700 text-xs flex-1 truncate"
                                  title={sub.name}
                                >
                                  {sub.code || sub.name}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <div className="w-28">
                                    <input
                                      type="time"
                                      title={`Override start time (default: ${formData.start_time})`}
                                      className="w-full border border-slate-300 p-1 text-xs rounded outline-none focus:ring-1 focus:ring-blue-500"
                                      value={rule.start_time || ''}
                                      onChange={(e) =>
                                        updateSubjectRule(sub.id, 'start_time', e.target.value)
                                      }
                                    />
                                  </div>
                                  <div className="w-16">
                                    <input
                                      type="number"
                                      step="0.5"
                                      min="0.5"
                                      placeholder={`${formData.hours_per_day}h`}
                                      title={`Override hours/day (default: ${formData.hours_per_day}h)`}
                                      className="w-full border border-slate-300 p-1 text-xs rounded outline-none focus:ring-1 focus:ring-blue-500"
                                      value={rule.hours_per_day ?? ''}
                                      onChange={(e) =>
                                        updateSubjectRule(
                                          sub.id,
                                          'hours_per_day',
                                          e.target.value === '' ? '' : parseFloat(e.target.value)
                                        )
                                      }
                                    />
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {formData.scheduling_mode === 'flexible' && (
                  <div className="bg-purple-50/50 border border-purple-100 p-5 rounded-xl space-y-4 animate-in fade-in">
                    <p className="text-xs text-purple-700 font-medium">
                      Assign specific dates, days, and start times to individual subjects to run multiple classes on the same day.
                    </p>

                    {resolvedSubjects.length === 0 ? (
                      <div className="text-center text-sm text-purple-400 py-4 italic">
                        Please select a Qualification Template first.
                      </div>
                    ) : (
                      <div className="space-y-3 max-h-[340px] overflow-y-auto pr-2 custom-scrollbar">
                        {resolvedSubjects.map((sub: any) => {
                          const rule = formData.subject_rules[sub.id] || {};
                          const selectedDays: number[] = Array.isArray(rule.allowed_days)
                            ? rule.allowed_days
                            : [];
                          const hasNoDays = selectedDays.length === 0;
                          return (
                            <div
                              key={sub.id}
                              className={`bg-white border p-3 rounded-lg shadow-sm transition-colors space-y-3 ${
                                hasNoDays
                                  ? 'border-amber-200 hover:border-amber-300'
                                  : 'border-purple-100 hover:border-purple-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div
                                  className="font-bold text-slate-800 text-sm truncate"
                                  title={sub.name}
                                >
                                  {sub.code || sub.name}
                                </div>
                                {hasNoDays && (
                                  <span className="shrink-0 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 border border-amber-200 flex items-center gap-1">
                                    <CalendarOff size={10} /> No Days Set
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-12 gap-2 items-end">
                                <div className="col-span-4">
                                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                                    Start Date
                                  </label>
                                  <input
                                    type="date"
                                    className="w-full border border-slate-300 p-1.5 text-xs rounded outline-none focus:ring-1 focus:ring-purple-500"
                                    value={rule.start_date || ''}
                                    onChange={(e) =>
                                      updateSubjectRule(sub.id, 'start_date', e.target.value)
                                    }
                                  />
                                </div>
                                <div className="col-span-4">
                                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                                    Start Time
                                  </label>
                                  <input
                                    type="time"
                                    className="w-full border border-slate-300 p-1.5 text-xs rounded outline-none focus:ring-1 focus:ring-purple-500"
                                    value={rule.start_time || ''}
                                    onChange={(e) =>
                                      updateSubjectRule(sub.id, 'start_time', e.target.value)
                                    }
                                  />
                                </div>
                                <div className="col-span-4">
                                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                                    Hrs / Session
                                  </label>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0.5"
                                    placeholder={`${formData.hours_per_day}h`}
                                    className="w-full border border-slate-300 p-1.5 text-xs rounded outline-none focus:ring-1 focus:ring-purple-500"
                                    value={rule.hours_per_day ?? ''}
                                    onChange={(e) =>
                                      updateSubjectRule(
                                        sub.id,
                                        'hours_per_day',
                                        e.target.value === '' ? '' : parseFloat(e.target.value)
                                      )
                                    }
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                                  Days
                                </label>
                                <div className="flex gap-1">
                                  {DAYS_MAP.map((day) => (
                                    <button
                                      key={day.id}
                                      type="button"
                                      onClick={() => toggleSubjectDay(sub.id, day.id)}
                                      className={`w-7 h-7 rounded flex items-center justify-center text-xs font-bold transition-all ${
                                        selectedDays.includes(day.id)
                                          ? 'bg-purple-600 text-white'
                                          : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                                      }`}
                                    >
                                      {day.short}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-between items-center text-xs font-bold text-slate-500 uppercase px-1 border-t border-slate-100 pt-4">
                <div>
                  Total Hours: <span className="text-slate-800">{totalHours}</span>
                </div>
                <div>
                  Sessions Required: <span className="text-slate-800">{sessionsRequired}</span>
                </div>
                <div>
                  Est. Finish:{' '}
                  <span className="text-blue-600">{estimatedCompletion || 'Pending'}</span>
                </div>
              </div>
            </form>
          </div>

          <div className="flex-1 bg-slate-50 flex flex-col min-w-[350px] relative border-l border-slate-200">
            <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-white shadow-sm z-10">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                  <CalIcon size={18} className="text-blue-600" /> Class Schedule
                </h3>
                {formData.scheduling_mode === 'flexible' &&
                  resolvedSubjects.length > 0 &&
                  unscheduledSubjects.length === 0 && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                      <CheckCircle2 size={11} /> All Units Scheduled
                    </span>
                  )}
              </div>
              <div className="flex items-center gap-2">
                {calculating && <Loader2 size={16} className="animate-spin text-blue-500" />}
                <button
                  type="button"
                  onClick={handleDownloadSchedulePDF}
                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 border border-slate-200"
                  title="Download Preview as PDF"
                >
                  <Download size={14} /> PDF
                </button>
              </div>
            </div>

            {formData.scheduling_mode === 'flexible' && unscheduledSubjects.length > 0 && (
              <div className="mx-4 mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 shadow-sm">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-800">
                  <CalendarOff size={14} className="text-amber-600 shrink-0" />
                  {unscheduledSubjects.length} of {resolvedSubjects.length} Units Missing Days
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2 max-h-20 overflow-y-auto custom-scrollbar">
                  {unscheduledSubjects.map((sub: any) => (
                    <span
                      key={sub.id}
                      title={sub.name}
                      className="text-[10px] font-bold bg-white text-amber-800 border border-amber-200 px-2 py-0.5 rounded-md truncate max-w-[180px]"
                    >
                      {sub.code || sub.name.split(' ')[0]}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {hasOverlaps && (
              <div className="mx-4 mt-4 p-3 bg-orange-50 border border-orange-200 rounded-lg flex items-start gap-2 text-orange-800 text-sm shadow-sm animate-in slide-in-from-top-2">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-orange-500" />
                <div>
                  <strong className="block">Time Clash Detected</strong>
                  <span className="text-xs opacity-90 block mt-0.5">
                    Two or more classes overlap in time. Adjust per-unit Start Times to separate morning and afternoon sessions.
                  </span>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
              {timeline.length === 0 ? (
                <div className="text-center py-10 text-slate-400 italic text-sm">
                  Select a Template and Start Date to generate the schedule.
                </div>
              ) : (
                timeline.map((item, idx) => {
                  if (item.type === 'term_marker') {
                    return (
                      <div
                        key={`term-${idx}`}
                        className="mx-2 mt-6 mb-3 p-3 bg-slate-800 text-white rounded-xl text-sm font-bold uppercase tracking-wider flex items-center gap-2 shadow-md"
                      >
                        <Flag size={16} className="text-blue-400" /> {item.summary}
                      </div>
                    );
                  }

                  if (item.type === 'holiday' || item.type === 'manual_skip') {
                    return (
                      <div
                        key={`gap-${idx}`}
                        className="p-2.5 mx-2 rounded-lg border border-dashed border-slate-300 bg-slate-100 flex items-center justify-between gap-3 opacity-80"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-6 flex justify-center text-slate-400">
                            <CalendarOff size={16} />
                          </div>
                          <div>
                            <div className="font-bold text-slate-600 text-sm">
                              {item.start.toLocaleDateString('en-AU', {
                                weekday: 'short',
                                day: 'numeric',
                                month: 'short'
                              })}
                            </div>
                            <div className="text-[10px] font-bold text-slate-500 uppercase">
                              {item.summary}
                            </div>
                          </div>
                        </div>
                        {item.type === 'manual_skip' && (
                          <button
                            type="button"
                            onClick={() =>
                              removeOverrideDate('exclude', getLocalIsoString(item.start))
                            }
                            className="text-slate-400 hover:text-red-500 p-1 transition-colors"
                            title="Restore Date"
                          >
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </div>
                    );
                  }

                  const isOverlap = overlappingEventIds.has(item.id);
                  const currentClassNum = classCounter++;
                  const unitKey = item.subjectId || item.summary;
                  unitSessionCounter[unitKey] = (unitSessionCounter[unitKey] || 0) + 1;
                  const unitInstanceNum = unitSessionCounter[unitKey];
                  const unitTotal = unitTotalSessions[unitKey] || unitInstanceNum;

                  return (
                    <div
                      key={`class-${idx}`}
                      className={`p-3 rounded-lg border shadow-sm flex items-center justify-between gap-4 group transition-colors ${
                        isOverlap
                          ? 'bg-orange-50 border-orange-200 hover:border-orange-300'
                          : 'bg-white border-slate-200 hover:border-red-200'
                      }`}
                    >
                      <div className="flex items-center gap-4 flex-1 min-w-0">
                        <div className="text-xs font-bold text-slate-300 w-6 shrink-0">
                          {currentClassNum}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`font-bold text-sm ${
                              isOverlap ? 'text-orange-800' : 'text-slate-700'
                            } flex items-center gap-2`}
                          >
                            {item.start.toLocaleDateString('en-AU', {
                              weekday: 'short',
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric'
                            })}
                            <span className="text-[11px] font-mono font-semibold text-slate-400">
                              {formatTimeHHMM(item.start)}–{formatTimeHHMM(item.end)}
                            </span>
                            {isOverlap && (
                              <AlertTriangle
                                size={14}
                                className="text-orange-500"
                                title="Overlapping class times"
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span
                              className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                isOverlap
                                  ? 'bg-orange-100 text-orange-700'
                                  : 'bg-purple-100 text-purple-700'
                              }`}
                            >
                              #{unitInstanceNum}/{unitTotal}
                            </span>
                            <div
                              className={`text-[10px] font-bold truncate ${
                                isOverlap ? 'text-orange-600' : 'text-purple-600'
                              }`}
                              title={item.summary}
                            >
                              {item.summary}
                            </div>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSkipDateFromList(item.start)}
                        className="text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity p-1 shrink-0"
                        title="Skip this date"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-4 bg-white border-t border-slate-200 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-2">
                  Inject Manual Makeup Session
                </label>
                <div className="flex gap-2">
                  <input
                    type="date"
                    className="flex-1 border border-slate-300 p-2 rounded-lg text-sm outline-none focus:ring-1 focus:ring-emerald-500"
                    value={newAddDate}
                    onChange={(e) => setNewAddDate(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={handleAddManualDate}
                    className="bg-emerald-600 text-white px-3 py-2 rounded-lg font-bold text-sm flex items-center gap-1 hover:bg-emerald-700"
                  >
                    <Plus size={16} /> Add Date
                  </button>
                </div>
                {formData.additional_dates.length > 0 && (
                  <div className="mt-3 space-y-1.5 max-h-24 overflow-y-auto custom-scrollbar">
                    {formData.additional_dates.map((d) => (
                      <div
                        key={d}
                        className="flex justify-between items-center p-2 bg-emerald-50 border border-emerald-100 rounded-lg text-sm text-emerald-800"
                      >
                        <span className="font-bold">
                          {new Date(d).toLocaleDateString('en-AU', {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric'
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeOverrideDate('add', d)}
                          className="text-emerald-500 hover:text-red-500 transition-colors"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-slate-600 hover:bg-slate-200 rounded-lg font-bold transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="schedule-form"
            disabled={loading || calculating}
            className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-bold disabled:opacity-50 flex items-center gap-2 shadow-sm transition-all"
          >
            {loading && <Loader2 className="animate-spin" size={16} />}
            {initialData ? 'Update Cohort' : 'Generate Schedule'}
          </button>
        </div>
      </div>
    </div>
  );
};
