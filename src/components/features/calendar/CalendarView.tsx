import React, { useState, useEffect } from 'react';
import { ApiService } from '../../../services/api';
import { supabase } from '../../../services/supabase';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Calendar as CalIcon,
  Clock,
  User,
  X,
  Filter,
  Download,
  Printer,
  Globe,
  MapPin,
  GraduationCap,
  Layers
} from 'lucide-react';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Tasteful palette to visually distinguish cohorts in "Show All" mode
const COHORT_COLORS = [
  '#2563eb', // blue-600
  '#7c3aed', // violet-600
  '#0d9488', // teal-600
  '#d97706', // amber-600
  '#db2777', // pink-600
  '#059669', // emerald-600
  '#4f46e5', // indigo-600
  '#ea580c'  // orange-600
];

const getCohortColor = (instanceId: string) => {
  let hash = 0;
  for (let i = 0; i < instanceId.length; i++) {
    hash = instanceId.charCodeAt(i) + ((hash << 5) - hash);
  }
  return COHORT_COLORS[Math.abs(hash) % COHORT_COLORS.length];
};

const getLocalIsoString = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const formatTimeShort = (date: Date) => {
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
        try { t = JSON.parse(t); } catch (e) { break; }
      }
      let h = y.holidays;
      while (typeof h === 'string') {
        try { h = JSON.parse(h); } catch (e) { break; }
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

export const CalendarView = () => {
  const [loading, setLoading] = useState(true);

  const [currentDate, setCurrentDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [events, setEvents] = useState<any[]>([]);
  const [instances, setInstances] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [academicYears, setAcademicYears] = useState<any[]>([]);
  const [holidayMap, setHolidayMap] = useState<Record<string, boolean>>({});

  const [selectedFilter, setSelectedFilter] = useState('all');
  const [filterType, setFilterType] = useState<'all' | 'cohort' | 'teacher'>('all');
  const [selectedEvent, setSelectedEvent] = useState<any | null>(null);

  useEffect(() => {
    loadCalendarData();
  }, []);

  const loadCalendarData = async () => {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();

      const [iRes, tRes, subRes, yearRes, aRes, teachRes, settingsRes] = await Promise.all([
        ApiService.getCourseInstances(),
        ApiService.getAll('course_templates'),
        ApiService.getSubjects(),
        ApiService.getAll('academic_years'),
        ApiService.getAllocationsGlobal(),
        supabase.from('teachers').select('*'),
        ApiService.getSettings().catch(() => null)
      ]);

      let filteredInstances = iRes || [];
      let filteredTemplates = tRes || [];
      let filteredAllocations = aRes || [];
      let filteredTeachers = teachRes.data || [];
      const filteredSubjects = subRes || [];
      const rawYears: any[] = yearRes || [];

      if (user) {
        let myOrgId = null;

        try {
          const { data: profile } = await supabase
            .from('user_profiles')
            .select('organization_id')
            .eq('id', user.id)
            .maybeSingle();
          if (profile) myOrgId = profile.organization_id;
        } catch (e) {}

        if (!myOrgId) {
          const myKnownTeacher = filteredTeachers.find(
            (t) => t.user_id === user.id && t.organization_id
          );
          myOrgId = myKnownTeacher?.organization_id;
        }

        const isMine = (item: any) => {
          if (myOrgId && item.organization_id) return item.organization_id === myOrgId;
          return item.user_id === user.id;
        };

        const isMineOrGlobal = (item: any) => {
          if (!item.organization_id) return true;
          if (myOrgId) return item.organization_id === myOrgId;
          return item.user_id === user.id;
        };

        filteredInstances = filteredInstances.filter(isMine);
        filteredTeachers = filteredTeachers.filter(isMine);
        filteredTemplates = filteredTemplates.filter(isMineOrGlobal);

        const validInstanceIds = new Set(filteredInstances.map((i) => i.id));
        filteredAllocations = filteredAllocations.filter((a) => validInstanceIds.has(a.instance_id));
      }

      setInstances(filteredInstances);
      setTeachers(filteredTeachers);

      const { generateAllEventsForInstance } = await import('../../../utils/scheduler');
      let allGeneratedEvents: any[] = [];

      filteredInstances.forEach((instance: any) => {
        if (instance.status === 'completed' || instance.status === 'archived') return;

        const template = filteredTemplates.find((t: any) => t.id === instance.template_id);

        if (template) {
          const instanceState = (
            instance.state || settingsRes?.state || settingsRes?.default_state || 'VIC'
          )
            .toString()
            .toUpperCase();
          const cohortYears = getFilteredAndNormalizedYears(rawYears, instanceState);

          let rules = instance.subject_rules || {};
          if (typeof rules === 'string') {
            try { rules = JSON.parse(rules); } catch (e) { rules = {}; }
          }

          const adds = Array.isArray(rules._additional_dates)
            ? rules._additional_dates
            : Array.isArray(instance.additional_dates)
            ? instance.additional_dates
            : [];
          const rems = Array.isArray(rules._excluded_dates)
            ? rules._excluded_dates
            : Array.isArray(instance.excluded_dates)
            ? instance.excluded_dates
            : [];

          const instanceOverrides = [
            ...adds.map((d: string) => ({ instance_id: instance.id, override_date: d, action_type: 'add' })),
            ...rems.map((d: string) => ({ instance_id: instance.id, override_date: d, action_type: 'remove' }))
          ];

          const instanceEvents = generateAllEventsForInstance(
            instance,
            cohortYears,
            template as any,
            filteredSubjects as any[],
            filteredTeachers,
            instanceOverrides
          );

          const hydratedEvents = instanceEvents.map((ev: any) => {
            const allocation = filteredAllocations.find(
              (a: any) => a.instance_id === ev.instanceId && a.subject_id === ev.subjectId
            );
            const teacher = filteredTeachers.find((t: any) => t.id === allocation?.teacher_id);

            const eventStart = ev.start instanceof Date ? ev.start : new Date(ev.start);
            const eventEnd = ev.end instanceof Date ? ev.end : new Date(ev.end);

            const locName = rules._location_name || rules._default_venue || '';
            const baseMode = instance.delivery_mode || 'Blended';
            const finalLocation = locName
              ? `${baseMode} (${locName})`
              : baseMode === 'Online'
              ? 'Online'
              : 'On Campus';

            return {
              ...ev,
              start: eventStart,
              end: eventEnd,
              teacherId: teacher?.id,
              teacherName: teacher?.name || 'Unassigned',
              teacherColor: teacher?.color || '#94a3b8',
              teacherEmail: teacher?.email,
              location: finalLocation,
              isUnassigned: !teacher,
              uniqueKey: `${instance.id}|${getLocalIsoString(eventStart)}|${formatTimeShort(eventStart)}|${teacher?.id || 'unassigned'}|${ev.summary}`
            };
          });
          allGeneratedEvents = [...allGeneratedEvents, ...hydratedEvents];
        }
      });

      const uniqueEventsMap = new Map();
      allGeneratedEvents.forEach((ev) => {
        if (!uniqueEventsMap.has(ev.uniqueKey)) uniqueEventsMap.set(ev.uniqueKey, ev);
      });
      setEvents(Array.from(uniqueEventsMap.values()));

      const globalState = (settingsRes?.state || settingsRes?.default_state || 'VIC')
        .toString()
        .toUpperCase();
      const globalYears = getFilteredAndNormalizedYears(rawYears, globalState);

      const hMap: Record<string, boolean> = {};
      globalYears.forEach((y: any) => {
        y.holidays.forEach((h: any) => {
          const hDate = new Date(h.date);
          if (!isNaN(hDate.getTime())) {
            hMap[getLocalIsoString(hDate)] = true;
          }
        });
      });

      setHolidayMap(hMap);
      setAcademicYears(globalYears);
    } catch (error) {
      console.error('Calendar Load Failed', error);
    } finally {
      setLoading(false);
    }
  };

  const handleFilterChange = (val: string) => {
    setSelectedFilter(val);
    if (val === 'all') {
      setFilterType('all');
    } else {
      const isTeacher = teachers.some((t) => t.id === val);
      setFilterType(isTeacher ? 'teacher' : 'cohort');
    }
  };

  const filteredEvents =
    selectedFilter === 'all'
      ? events
      : filterType === 'teacher'
      ? events.filter((e) => e.teacherId === selectedFilter)
      : events.filter((e) => e.instanceId === selectedFilter);

  // Group a day's events by cohort when in "Show All" mode
  const groupDayEventsByCohort = (dayEvents: any[]) => {
    const groups = new Map<string, any[]>();
    dayEvents.forEach((ev) => {
      const key = ev.instanceId || ev.courseName;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(ev);
    });

    return Array.from(groups.entries())
      .map(([instanceId, units]) => {
        const sortedUnits = [...units].sort((a, b) => a.start.getTime() - b.start.getTime());
        const earliestStart = sortedUnits[0].start;
        const latestEnd = sortedUnits.reduce(
          (max, u) => (u.end.getTime() > max.getTime() ? u.end : max),
          sortedUnits[0].end
        );

        return {
          isGroupedCohort: true,
          instanceId,
          courseName: sortedUnits[0].courseName,
          start: earliestStart,
          end: latestEnd,
          location: sortedUnits[0].location,
          cohortColor: getCohortColor(instanceId),
          units: sortedUnits
        };
      })
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  };

  const getTermForDate = (date: Date) => {
    const time = date.getTime();
    for (const y of academicYears) {
      for (const t of y.terms) {
        const tStart = new Date(t.start_date || t.start).setHours(0, 0, 0, 0);
        const tEnd = new Date(t.end_date || t.end).setHours(23, 59, 59, 999);
        if (time >= tStart && time <= tEnd) return t.name;
      }
    }
    return 'Out of Term / Break';
  };

  const handleExportCSV = () => {
    if (filteredEvents.length === 0) return alert('No events to export.');

    const sortedEvents = [...filteredEvents].sort((a, b) => a.start.getTime() - b.start.getTime());
    const headers = ['Date', 'Start Time', 'End Time', 'Subject', 'Teacher', 'Cohort', 'Location', 'Term'];

    const rows = sortedEvents.map((ev) => {
      const dateStr = ev.start.toLocaleDateString('en-GB');

      return [
        `"${dateStr}"`,
        ev.start.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        ev.end.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        `"${ev.summary}"`,
        `"${ev.teacherName}"`,
        `"${ev.courseName}"`,
        `"${ev.location || ''}"`,
        `"${getTermForDate(ev.start)}"`
      ].join(',');
    });

    const blob = new Blob([headers.join(',') + '\n' + rows.join('\n')], {
      type: 'text/csv;charset=utf-8;'
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `Schedule_Export.csv`;
    link.click();
  };

  const handleSmartPrint = () => {
    if (filterType === 'teacher') {
      printTeacherGrid();
    } else {
      alert('Please select a Teacher from the dropdown to print their monthly schedule.');
    }
  };

  const printTeacherGrid = () => {
    const teacherName = teachers.find((t) => t.id === selectedFilter)?.name || 'Teacher Schedule';
    const printWindow = window.open('', '', 'height=600,width=800');
    if (!printWindow) return;

    const pYear = currentDate.getFullYear();
    const pMonth = currentDate.getMonth();
    const pFirstDay = new Date(pYear, pMonth, 1).getDay();
    const adjustedFirstDay = pFirstDay === 0 ? 6 : pFirstDay - 1;
    const pDaysInMonth = new Date(pYear, pMonth + 1, 0).getDate();

    let cellsHtml = '';

    for (let i = 0; i < 42; i++) {
      const dayNum = i - adjustedFirstDay + 1;

      if (dayNum > 0 && dayNum <= pDaysInMonth) {
        const cellDate = new Date(pYear, pMonth, dayNum);
        const dateKey = getLocalIsoString(cellDate);

        const dayEvents = filteredEvents
          .filter((e) => getLocalIsoString(e.start) === dateKey)
          .sort((a, b) => a.start.getTime() - b.start.getTime());
        const isNonWorkingDay = isSchoolHoliday(cellDate) || !!holidayMap[dateKey];

        const eventsHtml = dayEvents
          .map((ev) => {
            const timeLabel = `${formatTimeShort(ev.start)}–${formatTimeShort(ev.end)}`;
            return `<div class="event"><div class="time">${timeLabel}</div><div class="subject">• ${ev.summary}</div><div class="cohort">${ev.courseName}</div></div>`;
          })
          .join('');

        cellsHtml += `<div class="cell ${isNonWorkingDay ? 'bg-gray' : ''}"><div class="day-num">${dayNum}</div>${eventsHtml}</div>`;
      } else {
        cellsHtml += `<div class="cell bg-gray"></div>`;
      }
      if (dayNum >= pDaysInMonth && (i + 1) % 7 === 0) break;
    }

    printWindow.document.write(`
      <html>
        <head>
          <title>${teacherName} - ${MONTH_NAMES[pMonth]} ${pYear}</title>
          <style>
            body { font-family: 'Segoe UI', sans-serif; padding: 20px; } 
            h1 { text-align: center; color: #333; margin-bottom: 5px; } 
            h2 { text-align: center; color: #666; margin-top: 0; font-size: 18px; font-weight: normal; margin-bottom: 30px; } 
            .grid-container { display: grid; grid-template-columns: repeat(7, 1fr); border-top: 1px solid #ddd; border-left: 1px solid #ddd; } 
            .header-cell { background: #f1f5f9; padding: 10px; text-align: center; font-weight: bold; border-right: 1px solid #ddd; border-bottom: 1px solid #ddd; text-transform: uppercase; font-size: 12px; color: #475569; } 
            .cell { border-right: 1px solid #ddd; border-bottom: 1px solid #ddd; min-height: 120px; padding: 8px; } 
            .bg-gray { background: #f1f5f9 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; } 
            .day-num { font-weight: bold; color: #333; margin-bottom: 8px; font-size: 14px; } 
            .event { margin-bottom: 8px; font-size: 11px; line-height: 1.35; } 
            .time { font-weight: bold; color: #2563eb; font-size: 10px; }
            .subject { font-weight: bold; color: #0f172a; } 
            .cohort { color: #64748b; }
          </style>
        </head>
        <body>
          <h1>${teacherName}</h1>
          <h2>${MONTH_NAMES[pMonth]} ${pYear}</h2>
          <div class="grid-container">
            <div class="header-cell">Mon</div><div class="header-cell">Tue</div><div class="header-cell">Wed</div>
            <div class="header-cell">Thu</div><div class="header-cell">Fri</div><div class="header-cell">Sat</div><div class="header-cell">Sun</div>
            ${cellsHtml}
          </div>
          <script>window.onload = function() { window.print(); }</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const isSchoolHoliday = (dateObj: Date) => {
    const time = dateObj.getTime();
    let hasTermsDefined = false;

    for (const y of academicYears) {
      if (y.terms.length > 0) {
        hasTermsDefined = true;
        for (const t of y.terms) {
          const tStart = new Date(t.start_date || t.start).setHours(0, 0, 0, 0);
          const tEnd = new Date(t.end_date || t.end).setHours(23, 59, 59, 999);
          if (time >= tStart && time <= tEnd) {
            return false;
          }
        }
      }
    }
    return hasTermsDefined;
  };

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const getDaysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
  const getFirstDayOfMonth = (y: number, m: number) => {
    const day = new Date(y, m, 1).getDay();
    return day === 0 ? 6 : day - 1;
  };

  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfMonth(year, month);
  const days = Array.from({ length: 42 }, (_, i) => {
    const dayNum = i - firstDay + 1;
    if (dayNum > 0 && dayNum <= daysInMonth) return dayNum;
    return null;
  });

  const handlePrev = () => setCurrentDate(new Date(year, month - 1, 1));
  const handleNext = () => setCurrentDate(new Date(year, month + 1, 1));
  const handleToday = () => {
    const now = new Date();
    setCurrentDate(new Date(now.getFullYear(), now.getMonth(), 1));
  };

  const getUnitRangeForEvent = (event: any) => {
    const unitEvents = events.filter(
      (e) => e.instanceId === event.instanceId && e.summary === event.summary
    );
    if (unitEvents.length === 0) return '';

    const sortedEvents = [...unitEvents].sort((a, b) => a.start.getTime() - b.start.getTime());
    const firstDate = sortedEvents[0].start;
    const lastDate = sortedEvents[sortedEvents.length - 1].start;

    const formatStr = (d: Date) =>
      d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
    if (firstDate.getTime() === lastDate.getTime()) return formatStr(firstDate);
    return `${formatStr(firstDate)} - ${formatStr(lastDate)}`;
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 className="animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="p-8 h-full flex flex-col bg-slate-50 relative">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center mb-6 gap-4">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <CalIcon className="text-blue-600" />
            {MONTH_NAMES[month]} {year}
          </h1>

          <div className="relative ml-6">
            <Filter className="absolute left-3 top-2.5 text-slate-400" size={16} />
            <select
              value={selectedFilter}
              onChange={(e) => handleFilterChange(e.target.value)}
              className="pl-10 pr-4 py-2 border border-slate-300 rounded-lg bg-white text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 shadow-sm cursor-pointer min-w-[240px]"
            >
              <option value="all">Show All (By Course)</option>
              <optgroup label="Cohorts (Unit Detail)">
                {instances.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Teachers (Unit Detail)">
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {filterType !== 'all' && (
            <button
              onClick={() => handleFilterChange('all')}
              className="text-xs font-bold text-slate-500 hover:text-blue-600 bg-white border border-slate-200 px-2.5 py-1.5 rounded-lg transition-colors"
            >
              Clear Filter
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleExportCSV}
            className="px-3 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-bold text-sm shadow-sm flex items-center gap-2"
          >
            <Download size={16} /> CSV
          </button>
          {filterType === 'teacher' && (
            <button
              onClick={handleSmartPrint}
              className="px-3 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 font-bold text-sm shadow-sm flex items-center gap-2 mr-4 transition-colors"
              title="Print Monthly Schedule"
            >
              <Printer size={16} /> Print Month Grid
            </button>
          )}
          <div className="flex gap-1 bg-white p-1 rounded-lg border shadow-sm">
            <button onClick={handlePrev} className="p-1.5 hover:bg-slate-50 rounded">
              <ChevronLeft size={20} />
            </button>
            <button onClick={handleToday} className="px-3 py-1.5 text-sm font-bold hover:bg-slate-50 rounded">
              Today
            </button>
            <button onClick={handleNext} className="p-1.5 hover:bg-slate-50 rounded">
              <ChevronRight size={20} />
            </button>
          </div>
        </div>
      </div>

      {/* Days Header */}
      <div className="grid grid-cols-7 mb-2">
        {DAYS_OF_WEEK.map((d) => (
          <div key={d} className="text-center font-bold text-slate-500 text-sm uppercase">
            {d}
          </div>
        ))}
      </div>

      {/* Calendar Grid */}
      <div className="grid grid-cols-7 flex-1 gap-px bg-slate-200 border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        {days.map((day, idx) => {
          if (!day) return <div key={idx} className="bg-slate-50/50" />;

          const cellDate = new Date(year, month, day);
          const dateKey = getLocalIsoString(cellDate);

          const rawDayEvents = filteredEvents
            .filter((e) => getLocalIsoString(e.start) === dateKey)
            .sort((a, b) => a.start.getTime() - b.start.getTime());

          const displayItems =
            filterType === 'all' ? groupDayEventsByCohort(rawDayEvents) : rawDayEvents;

          const isToday = getLocalIsoString(new Date()) === dateKey;
          const isNonWorkingDay = isSchoolHoliday(cellDate) || !!holidayMap[dateKey];

          return (
            <div
              key={idx}
              className={`p-2 min-h-[120px] overflow-hidden transition-colors group ${
                isNonWorkingDay ? 'bg-slate-100' : 'bg-white hover:bg-slate-50'
              }`}
            >
              <div className="text-sm font-bold text-slate-400 mb-1 flex justify-between items-center">
                <span
                  className={
                    isToday
                      ? 'bg-blue-600 text-white w-6 h-6 flex items-center justify-center rounded-full shadow-sm'
                      : ''
                  }
                >
                  {day}
                </span>
                <div className="flex items-center gap-1">
                  {displayItems.length > 0 && (
                    <span className="text-[10px] bg-white border border-slate-200 px-1.5 py-0.5 rounded text-slate-500 font-bold shadow-sm">
                      {displayItems.length}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 overflow-y-auto max-h-[140px] pr-1 custom-scrollbar">
                {filterType === 'all'
                  ? displayItems.map((group: any, i: number) => (
                      <div
                        key={i}
                        onClick={() => setSelectedEvent(group)}
                        className="text-[10px] p-1.5 rounded border-l-4 shadow-sm cursor-pointer transition-transform hover:scale-[1.02] active:scale-95 text-white"
                        style={{
                          backgroundColor: group.cohortColor,
                          borderColor: 'rgba(255,255,255,0.4)'
                        }}
                      >
                        <div className="flex items-center justify-between gap-1 font-bold">
                          <span className="truncate flex items-center gap-1">
                            <GraduationCap size={10} className="shrink-0" />
                            {group.courseName}
                          </span>
                        </div>
                        <div className="flex items-center justify-between opacity-90 mt-0.5 text-[9px]">
                          <span className="font-mono">
                            {formatTimeShort(group.start)}–{formatTimeShort(group.end)}
                          </span>
                          <span className="bg-black/20 px-1 rounded font-bold">
                            {group.units.length} {group.units.length === 1 ? 'unit' : 'units'}
                          </span>
                        </div>
                      </div>
                    ))
                  : displayItems.map((ev: any, i: number) => (
                      <div
                        key={i}
                        onClick={() => setSelectedEvent(ev)}
                        className={`text-[10px] p-1.5 rounded border-l-4 shadow-sm cursor-pointer transition-transform hover:scale-[1.02] active:scale-95 ${
                          ev.isUnassigned ? 'bg-slate-100 border-slate-300 text-slate-500' : 'text-white'
                        }`}
                        style={{
                          backgroundColor: ev.isUnassigned ? '#f1f5f9' : ev.teacherColor,
                          borderColor: ev.isUnassigned ? '#cbd5e1' : undefined
                        }}
                      >
                        <div className="flex items-center justify-between gap-1 font-bold">
                          <span className="truncate">{ev.summary}</span>
                          <span className="shrink-0 font-mono text-[9px] opacity-85">
                            {formatTimeShort(ev.start)}
                          </span>
                        </div>
                        <div className="truncate opacity-90 flex items-center gap-1">
                          <User size={8} /> {ev.teacherName}
                        </div>
                      </div>
                    ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* EVENT DETAIL POPUP */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm p-4"
          onClick={() => setSelectedEvent(null)}
        >
          {selectedEvent.isGroupedCohort ? (
            /* GROUPED COHORT POPUP (from "Show All" view) */
            <div
              className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="p-6 relative text-white"
                style={{ backgroundColor: selectedEvent.cohortColor }}
              >
                <button
                  onClick={() => setSelectedEvent(null)}
                  className="absolute top-4 right-4 bg-black/15 hover:bg-black/25 text-white rounded-full p-1 transition-colors"
                >
                  <X size={18} />
                </button>
                <div className="text-xs font-bold uppercase tracking-wider opacity-85 flex items-center gap-1.5 mb-1">
                  <GraduationCap size={14} /> Cohort Day Summary
                </div>
                <h3 className="font-bold text-xl leading-tight pr-6">
                  {selectedEvent.courseName}
                </h3>
                <div className="text-xs opacity-90 mt-2 flex items-center gap-3">
                  <span>
                    {selectedEvent.start.toLocaleDateString('en-AU', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long'
                    })}
                  </span>
                  <span>&bull;</span>
                  <span className="font-mono">
                    {formatTimeShort(selectedEvent.start)}–{formatTimeShort(selectedEvent.end)}
                  </span>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <div className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <Layers size={13} /> Scheduled Units ({selectedEvent.units.length})
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1 custom-scrollbar">
                  {selectedEvent.units.map((u: any, idx: number) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-sm text-slate-800 leading-snug">
                          {u.summary}
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex items-center gap-2">
                          <span className="font-mono font-semibold text-blue-600">
                            {formatTimeShort(u.start)}–{formatTimeShort(u.end)}
                          </span>
                          <span>&bull;</span>
                          <span className="flex items-center gap-1 truncate">
                            <User size={11} /> {u.teacherName}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-100 flex justify-between items-center">
                  <span className="text-xs text-slate-500 flex items-center gap-1">
                    {selectedEvent.location && selectedEvent.location.includes('Online') ? (
                      <Globe size={13} className="text-blue-500" />
                    ) : (
                      <MapPin size={13} className="text-purple-500" />
                    )}
                    {selectedEvent.location || 'On Campus'}
                  </span>
                  <button
                    onClick={() => {
                      handleFilterChange(selectedEvent.instanceId);
                      setSelectedEvent(null);
                    }}
                    className="px-4 py-2 bg-blue-600 text-white text-xs font-bold rounded-lg hover:bg-blue-700 transition-colors shadow-sm"
                  >
                    Filter to This Cohort
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* INDIVIDUAL UNIT POPUP (from filtered view) */
            <div
              className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in duration-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="h-24 relative p-6 flex flex-col justify-end"
                style={{ backgroundColor: selectedEvent.teacherColor }}
              >
                <button
                  onClick={() => setSelectedEvent(null)}
                  className="absolute top-4 right-4 bg-black/10 hover:bg-black/20 text-white rounded-full p-1 transition-colors"
                >
                  <X size={18} />
                </button>
                <h3 className="text-white font-bold text-xl drop-shadow-md leading-tight">
                  {selectedEvent.summary}
                </h3>
              </div>
              <div className="p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-slate-100 rounded-lg text-slate-500">
                    <Clock size={20} />
                  </div>
                  <div>
                    <div className="font-bold text-slate-800">
                      {selectedEvent.start.toLocaleDateString('en-AU', {
                        weekday: 'long',
                        day: 'numeric',
                        month: 'long'
                      })}
                    </div>
                    <div className="text-sm text-slate-500">
                      {selectedEvent.start.toLocaleTimeString('en-AU', {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}{' '}
                      -{' '}
                      {selectedEvent.end.toLocaleTimeString('en-AU', {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="p-2 bg-slate-100 rounded-lg text-slate-500">
                    <User size={20} />
                  </div>
                  <div>
                    <div className="font-bold text-slate-800">{selectedEvent.teacherName}</div>
                    {selectedEvent.teacherEmail && (
                      <div className="text-sm text-slate-500">{selectedEvent.teacherEmail}</div>
                    )}
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-xs font-bold text-slate-400 uppercase mb-1">Cohort</div>
                    <div
                      className="font-medium text-slate-700 bg-slate-50 px-3 py-2 rounded-lg border border-slate-100 truncate"
                      title={selectedEvent.courseName}
                    >
                      {selectedEvent.courseName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-400 uppercase mb-1">Delivery</div>
                    <div
                      className={`font-medium px-3 py-2 rounded-lg border flex items-center gap-1.5 ${
                        selectedEvent.location && selectedEvent.location.includes('Online')
                          ? 'bg-blue-50 text-blue-700 border-blue-100'
                          : 'bg-purple-50 text-purple-700 border-purple-100'
                      }`}
                    >
                      {selectedEvent.location && selectedEvent.location.includes('Online') ? (
                        <Globe size={14} />
                      ) : (
                        <MapPin size={14} />
                      )}
                      {selectedEvent.location || 'On Campus'}
                    </div>
                  </div>
                </div>

                <div className="pt-1 border-t border-slate-100">
                  <div className="text-xs font-bold text-slate-400 uppercase mb-1 mt-3">
                    Full Unit Schedule
                  </div>
                  <div className="font-medium text-slate-700 bg-slate-50 px-3 py-2 rounded-lg border border-slate-100 flex items-center gap-2">
                    <CalIcon size={16} className="text-slate-400" />{' '}
                    {getUnitRangeForEvent(selectedEvent)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};