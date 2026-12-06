import React, { useState, useEffect, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import { ApiService } from '../../../services/api';
import { supabase } from '../../../services/supabase';
import { generateAllEventsForInstance } from '../../../utils/scheduler';
import type { Teacher, Course, Subject, AcademicYear } from '../../../services/api';
import {
  Users,
  GraduationCap,
  Calendar,
  TrendingUp,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Bell,
  AlertTriangle,
  User,
  Clock,
  BookOpen,
  CalendarOff,
  Plus,
  Trash2
} from 'lucide-react';

// Mobile View
import { TeacherMobileAgenda } from '../mobile/TeacherMobileAgenda';

const DAY_NAME_TO_NUM: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6
};

const normalizeDayNumbers = (days: any): number[] => {
  if (!Array.isArray(days)) return [1, 2, 3, 4, 5];
  const nums = days
    .map((d) => {
      if (typeof d === 'number' && d >= 0 && d <= 6) return d;
      if (typeof d === 'string') {
        if (/^[0-6]$/.test(d.trim())) return Number(d.trim());
        return DAY_NAME_TO_NUM[d.trim().toLowerCase().slice(0, 3)];
      }
      return undefined;
    })
    .filter((n): n is number => n !== undefined);
  return nums.length > 0 ? nums : [1, 2, 3, 4, 5];
};

const getFilteredAndNormalizedYears = (rawYears: AcademicYear[], selectedState: string) => {
  const cleanState = (selectedState || 'VIC').toUpperCase();

  return rawYears
    .map((y) => {
      let t = (y as any).terms;
      while (typeof t === 'string') {
        try { t = JSON.parse(t); } catch (e) { break; }
      }
      let h = (y as any).holidays;
      while (typeof h === 'string') {
        try { h = JSON.parse(h); } catch (e) { break; }
      }

      return {
        ...y,
        terms: Array.isArray(t) ? t : [],
        holidays: Array.isArray(h) ? h : []
      } as AcademicYear;
    })
    .filter((y) => {
      const s = ((y as any).state || '').toString().toUpperCase();
      if (s === 'NATIONAL' || s === 'ALL' || s === cleanState) return true;
      if (y.id && String(y.id).toUpperCase().includes(`-${cleanState}`)) return true;
      if (!s && !String(y.id).includes('-')) return true;
      return false;
    })
    .map((y) => {
      const terms = y.terms.map((term: any) => ({
        ...term,
        start_date: term.start_date || term.start,
        end_date: term.end_date || term.end,
        start: term.start || term.start_date,
        end: term.end || term.end_date,
        state: cleanState
      }));

      const holidays = y.holidays.map((hol: any) => ({
        ...hol,
        date: hol.date || hol.start || hol.start_date,
        state: cleanState
      }));

      return {
        ...y,
        terms,
        holidays,
        id: parseInt(String(y.id).split('-')[0], 10)
      } as AcademicYear;
    });
};

const getSubjectRules = (instance: any) => {
  let rules = instance.subject_rules;
  if (typeof rules === 'string') {
    try { rules = JSON.parse(rules); } catch (e) { rules = {}; }
  }
  return rules || {};
};

const getInstanceOverrides = (instance: any) => {
  const rules = getSubjectRules(instance);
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

  return [
    ...adds.map((d: string) => ({ instance_id: instance.id, override_date: d, action_type: 'add' })),
    ...rems.map((d: string) => ({ instance_id: instance.id, override_date: d, action_type: 'remove' }))
  ];
};

export const Dashboard = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<'admin' | 'teacher'>('teacher');
  const [userEmail, setUserEmail] = useState<string>('');
  const [allEvents, setAllEvents] = useState<any[]>([]);
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [teacherYear, setTeacherYear] = useState<number>(new Date().getFullYear());
  const [availableYears, setAvailableYears] = useState<number[]>([]);

  const [isMobile, setIsMobile] = useState(Capacitor.isNativePlatform() || window.innerWidth < 768);

  const [stats, setStats] = useState({
    activeCohorts: 0,
    totalTeachers: 0,
    totalUnitsRequired: 0,
    assignedUnits: 0,
    allocationPercentage: 0,
    staffUtilization: 0
  });
  const [teachersList, setTeachersList] = useState<Teacher[]>([]);
  const [allGeneratedEvents, setAllGeneratedEvents] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<{ id: string; type: 'error' | 'warning'; message: string }[]>([]);

  // --- TEACHER SPECIFIC STATE ---
  const [myProfile, setMyProfile] = useState<any>(null);
  const [blackoutDates, setBlackoutDates] = useState<any[]>([]);
  const [isAddingLeave, setIsAddingLeave] = useState(false);
  const [newLeaveStart, setNewLeaveStart] = useState('');
  const [newLeaveEnd, setNewLeaveEnd] = useState('');
  const [newLeaveReason, setNewLeaveReason] = useState('');

  useEffect(() => {
    const handleResize = () => setIsMobile(Capacitor.isNativePlatform() || window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (user) setUserEmail(user.email || '');

      const [iRes, tRes, aRes, tempRes, subRes, yRes] = await Promise.all([
        ApiService.getCourseInstances(),
        supabase.from('teachers').select('*'),
        ApiService.getAllocationsGlobal(),
        ApiService.getAll<Course>('course_templates'),
        ApiService.getSubjects(),
        ApiService.getAll<AcademicYear>('academic_years')
      ]);

      let instances = iRes || [];
      let teachers = tRes.data || [];
      let allocations = aRes || [];
      let templates = tempRes || [];
      const subjects = subRes || [];
      const rawAcademicYears = yRes || [];
      let myOrgId = null;
      let role: 'admin' | 'teacher' = 'teacher';

      const userEmailLower = (user?.email || '').trim().toLowerCase();

      if (user) {
        try {
          const { data: profile } = await supabase
            .from('user_profiles')
            .select('organization_id, role')
            .eq('id', user.id)
            .maybeSingle();
          if (profile) {
            myOrgId = profile.organization_id;
            if (profile.role === 'admin') role = 'admin';
          }
        } catch (e) {}

        if (!myOrgId) {
          const myKnownTeacher = teachers.find(
            (t) =>
              (t.user_id === user.id ||
                (t.email && t.email.trim().toLowerCase() === userEmailLower)) &&
              t.organization_id
          );
          myOrgId = myKnownTeacher?.organization_id;
        }

        setUserRole(role);

        const isMine = (item: any) => {
          if (myOrgId) {
            if (item.organization_id) return item.organization_id === myOrgId;
            return item.user_id === user.id;
          }
          return item.user_id === user.id;
        };

        const isMineOrGlobal = (item: any) => {
          if (!item.organization_id) return true;
          if (myOrgId) return item.organization_id === myOrgId;
          return item.user_id === user.id;
        };

        instances = instances.filter(isMine);
        teachers = teachers.filter(
          (t) => isMine(t) || (t.email && t.email.trim().toLowerCase() === userEmailLower)
        );
        templates = templates.filter(isMineOrGlobal);
        const validInstanceIds = new Set(instances.map((i) => i.id));
        allocations = allocations.filter((a) => validInstanceIds.has(a.instance_id));
      }

      const activeInstances = instances.filter(
        (i) => i.status !== 'completed' && i.status !== 'archived'
      );
      const tSchedules: Record<string, any[]> = {};
      const newAlerts: { id: string; type: 'error' | 'warning'; message: string }[] = [];
      const generatedEvents: any[] = [];
      const eventYearsSet = new Set<number>();

      teachers.forEach((t) => {
        tSchedules[t.id] = [];
      });

      activeInstances.forEach((instance) => {
        const template = templates.find((t) => t.id === instance.template_id);
        if (template) {
          const requiredSubjects = (template as any).sequenced_subjects?.length || 0;
          const assignedSubjects = allocations.filter((a: any) => a.instance_id === instance.id).length;

          // ALERT: Missing Unit Allocations
          if (assignedSubjects < requiredSubjects && instance.start_date) {
            const today = new Date();
            const startDate = new Date(instance.start_date);
            const daysUntil = Math.floor(
              (startDate.getTime() - today.getTime()) / (1000 * 3600 * 24)
            );
            if (daysUntil <= 28 && daysUntil >= 0) {
              newAlerts.push({
                id: `missing-${instance.id}`,
                type: daysUntil <= 14 ? 'error' : 'warning',
                message: `Cohort ${instance.name} starts in ${daysUntil} days but has ${
                  requiredSubjects - assignedSubjects
                } unassigned subjects.`
              });
            }
          }

          const instanceAcademicYears = getFilteredAndNormalizedYears(
            rawAcademicYears,
            (instance as any).state || 'VIC'
          );
          const safeOverrides = getInstanceOverrides(instance);
          const rules = getSubjectRules(instance);
          const locName = rules._location_name || rules._default_venue || '';
          const baseMode = instance.delivery_mode || 'On Campus';
          const resolvedLocation = locName ? `${baseMode} (${locName})` : baseMode;

          const normalizedInstance = {
            ...instance,
            subject_rules: rules,
            allowed_days: normalizeDayNumbers(instance.allowed_days)
          };

          const events = generateAllEventsForInstance(
            normalizedInstance as any,
            instanceAcademicYears,
            template as any,
            subjects,
            teachers,
            safeOverrides
          );

          // Flexible Overlap Detection (checks actual time clashes)
          if ((instance as any).scheduling_mode === 'flexible') {
            const sorted = [...events].sort((a, b) => a.start.getTime() - b.start.getTime());
            const overlapFound = sorted.some(
              (ev, idx) => idx < sorted.length - 1 && sorted[idx + 1].start.getTime() < ev.end.getTime()
            );
            if (overlapFound) {
              newAlerts.push({
                id: `overlap-${instance.id}`,
                type: 'warning',
                message: `Flexible Cohort ${instance.name} has overlapping class times on the same day.`
              });
            }
          }

          events.forEach((event) => {
            const allocation = allocations.find(
              (a: any) => a.instance_id === instance.id && a.subject_id === event.subjectId
            );
            if (allocation && allocation.teacher_id) {
              const eventDate = typeof event.start === 'string' ? new Date(event.start) : event.start;
              eventYearsSet.add(eventDate.getFullYear());
              const hydrated = {
                ...event,
                teacher_id: allocation.teacher_id,
                instanceName: instance.name,
                deliveryMode: baseMode,
                location: resolvedLocation
              };
              if (tSchedules[allocation.teacher_id]) tSchedules[allocation.teacher_id].push(hydrated);
              generatedEvents.push(hydrated);
            }
          });
        }
      });

      const sortedYears = Array.from(eventYearsSet).sort();
      setTeachersList(teachers);
      setAllGeneratedEvents(generatedEvents);
      setAvailableYears(sortedYears);

      if (user) {
        const currentTeacher = teachers.find(
          (t) =>
            t.user_id === user.id ||
            (t.email && t.email.trim().toLowerCase() === userEmailLower)
        );
        if (currentTeacher) {
          const myEvents = generatedEvents.filter((e) => e.teacher_id === currentTeacher.id);
          setAllEvents(myEvents);

          // Default teacher portal year to current year if they have classes, otherwise first scheduled year
          const thisYear = new Date().getFullYear();
          const myYears = Array.from(
            new Set(myEvents.map((e) => new Date(e.start).getFullYear()))
          ).sort();
          if (myYears.length > 0 && !myYears.includes(thisYear)) {
            setTeacherYear(myYears[0]);
          } else {
            setTeacherYear(thisYear);
          }

          if (role === 'teacher') {
            setMyProfile(currentTeacher);
            setBlackoutDates(currentTeacher.blackout_dates || []);
          }
        }
      }

      // ALERT: Trainer Double Bookings
      Object.keys(tSchedules).forEach((tId) => {
        const events = tSchedules[tId].sort((a, b) => a.start.getTime() - b.start.getTime());
        const teacherName = teachers.find((t) => t.id === tId)?.name || 'Unknown Teacher';
        for (let i = 0; i < events.length - 1; i++) {
          const current = events[i];
          const next = events[i + 1];
          if (next.start.getTime() < current.end.getTime()) {
            const dateStr = current.start.toLocaleDateString('en-AU', {
              weekday: 'short',
              day: 'numeric',
              month: 'short'
            });
            newAlerts.push({
              id: `clash-${tId}-${i}`,
              type: 'error',
              message: `Clash: ${teacherName} is double-booked on ${dateStr} (${current.instanceName} and ${next.instanceName}).`
            });
          }
        }
      });

      newAlerts.sort((a, b) => (a.type === 'error' ? -1 : 1) - (b.type === 'error' ? -1 : 1));
      setAlerts(newAlerts);

      const assignedUnits = allocations.filter((a: any) =>
        activeInstances.some((i) => i.id === a.instance_id)
      ).length;
      let totalUnitsRequired = 0;
      activeInstances.forEach((instance) => {
        const template = templates.find((t) => t.id === instance.template_id);
        if (template && (template as any).sequenced_subjects) {
          totalUnitsRequired += (template as any).sequenced_subjects.length;
        }
      });
      const uniqueTeachersAllocated = new Set(allocations.map((a: any) => a.teacher_id)).size;

      setStats({
        activeCohorts: activeInstances.length,
        totalTeachers: teachers.length,
        totalUnitsRequired,
        assignedUnits,
        allocationPercentage:
          totalUnitsRequired > 0 ? Math.round((assignedUnits / totalUnitsRequired) * 100) : 0,
        staffUtilization:
          teachers.length > 0 ? Math.round((uniqueTeachersAllocated / teachers.length) * 100) : 0
      });
    } catch (err: any) {
      console.error('Dashboard load failed:', err);
      setError(err.message || 'Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  // Compute Trainer Workload dynamically based on selectedYear ("all" or specific year)
  const trainerWorkload = useMemo(() => {
    const hoursMap: Record<string, number> = {};
    teachersList.forEach((t) => {
      hoursMap[t.id] = 0;
    });

    allGeneratedEvents.forEach((ev) => {
      const evDate = typeof ev.start === 'string' ? new Date(ev.start) : ev.start;
      if (selectedYear === 'all' || String(evDate.getFullYear()) === selectedYear) {
        if (hoursMap[ev.teacher_id] !== undefined) {
          hoursMap[ev.teacher_id] += ev.hours || ev.baseHours || 0;
        }
      }
    });

    return teachersList
      .map((teacher) => {
        const allocatedHours = Math.round(hoursMap[teacher.id] || 0);
        const maxHours = teacher.max_hours || 800;
        const capacityMetric = maxHours > 0 ? (allocatedHours / maxHours) * 100 : 0;
        return { ...teacher, allocatedHours, maxHours, capacityMetric };
      })
      .sort((a, b) => b.capacityMetric - a.capacityMetric);
  }, [teachersList, allGeneratedEvents, selectedYear]);

  // --- LEAVE MANAGEMENT FUNCTIONS ---
  const handleSaveLeave = async () => {
    if (!newLeaveStart || !newLeaveEnd || !myProfile) return;

    const newLeaveObj = {
      id: Math.random().toString(36).substr(2, 9),
      start: newLeaveStart,
      end: newLeaveEnd,
      reason: newLeaveReason || 'Leave / Unavailable'
    };

    const updatedDates = [...blackoutDates, newLeaveObj];

    const { error } = await supabase
      .from('teachers')
      .update({ blackout_dates: updatedDates })
      .eq('id', myProfile.id);

    if (!error) {
      setBlackoutDates(updatedDates);
      setIsAddingLeave(false);
      setNewLeaveStart('');
      setNewLeaveEnd('');
      setNewLeaveReason('');
    } else {
      console.error('Failed to save leave', error);
    }
  };

  const handleDeleteLeave = async (leaveId: string) => {
    const updatedDates = blackoutDates.filter((d) => d.id !== leaveId);

    const { error } = await supabase
      .from('teachers')
      .update({ blackout_dates: updatedDates })
      .eq('id', myProfile.id);

    if (!error) {
      setBlackoutDates(updatedDates);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full bg-slate-50 text-slate-400">
        <Loader2 className="animate-spin mr-2" /> Loading Dashboard...
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-8">
        <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 flex items-center gap-3">
          <AlertCircle />
          <div>
            <h3 className="font-bold">Error</h3>
            <p className="text-sm">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  if (isMobile) return <TeacherMobileAgenda events={allEvents} />;

  // ============================================================================
  // DESKTOP VIEW: TEACHER PORTAL
  // ============================================================================
  if (userRole === 'teacher') {
    const teacherYears = Array.from(
      new Set([new Date().getFullYear(), ...allEvents.map((e) => new Date(e.start).getFullYear())])
    ).sort();

    const eventsForSelectedYear = allEvents.filter(
      (e) => new Date(e.start).getFullYear() === teacherYear
    );
    const allocatedHours = eventsForSelectedYear.reduce(
      (sum, e) => sum + (e.hours || e.baseHours || 0),
      0
    );
    const maxHours = myProfile?.max_hours || 800;
    const capacityPercentage = Math.min((allocatedHours / maxHours) * 100, 100);
    const uniqueClasses = Array.from(new Set(eventsForSelectedYear.map((e) => e.summary)));

    return (
      <div className="p-8 space-y-8 h-full overflow-y-auto bg-slate-50">
        {/* Profile Header */}
        <div className="bg-white p-8 rounded-3xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center gap-6">
          <div className="w-24 h-24 bg-blue-600 rounded-full flex items-center justify-center text-white text-4xl font-bold shadow-md shrink-0">
            {myProfile ? myProfile.name.charAt(0) : <User size={40} />}
          </div>
          <div className="text-center md:text-left">
            <h1 className="text-3xl font-bold text-slate-800">
              {myProfile ? myProfile.name : 'Profile Not Linked'}
            </h1>
            <p className="text-slate-500 font-medium mt-1">{userEmail}</p>
            <div className="flex items-center justify-center md:justify-start gap-4 mt-4">
              <span className="bg-blue-50 text-blue-700 text-xs font-bold px-3 py-1.5 rounded-lg border border-blue-100">
                Teacher Profile
              </span>
              <span className="bg-slate-100 text-slate-600 text-xs font-bold px-3 py-1.5 rounded-lg">
                {myProfile?.employment_type || 'Staff'}
              </span>
            </div>
          </div>
        </div>

        {/* Info Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Workload & Alerts */}
          <div className="space-y-8">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex justify-between items-center mb-4 gap-2">
                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                  <Clock size={20} className="text-blue-600" /> Annual Workload
                </h3>
                <div className="flex items-center gap-2">
                  <select
                    value={teacherYear}
                    onChange={(e) => setTeacherYear(Number(e.target.value))}
                    className="text-xs font-bold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {teacherYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                  <span className="text-sm font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-lg">
                    {Math.round(allocatedHours)} / {maxHours} hrs
                  </span>
                </div>
              </div>
              <div className="w-full bg-slate-100 h-3 rounded-full overflow-hidden mb-2">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    capacityPercentage > 100
                      ? 'bg-red-500'
                      : capacityPercentage > 85
                      ? 'bg-orange-500'
                      : 'bg-blue-500'
                  }`}
                  style={{ width: `${capacityPercentage}%` }}
                ></div>
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col">
              <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-5">
                <Bell className="text-amber-500" size={20} /> Schedule Alerts
              </h3>
              <div className="max-h-[200px] overflow-y-auto pr-2 space-y-3 custom-scrollbar">
                {alerts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-6 text-slate-400">
                    <CheckCircle2 size={40} className="mb-3 text-emerald-400 opacity-50" />
                    <p className="font-medium text-slate-500">Your schedule is clear.</p>
                  </div>
                ) : (
                  alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="p-3.5 rounded-xl border bg-amber-50 border-amber-100 text-amber-800 text-sm flex gap-3 items-start"
                    >
                      <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-500" />
                      <span className="font-medium leading-relaxed">{alert.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Academic Profile & Leave */}
          <div className="space-y-8">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                <BookOpen size={20} className="text-purple-600" /> Assigned Units ({teacherYear})
              </h3>
              {uniqueClasses.length === 0 ? (
                <p className="text-sm text-slate-400 py-4 text-center border-2 border-dashed border-slate-100 rounded-xl">
                  No active units assigned for {teacherYear}.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {uniqueClasses.map((className, i) => (
                    <span
                      key={i}
                      className="bg-purple-50 text-purple-700 text-sm font-bold px-3 py-2 rounded-lg border border-purple-100"
                    >
                      {className as string}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* LEAVE MANAGEMENT PANEL */}
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
              <div className="flex justify-between items-center mb-5">
                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                  <CalendarOff size={20} className="text-red-500" /> Leave & Unavailability
                </h3>
                {!isAddingLeave && myProfile && (
                  <button
                    onClick={() => setIsAddingLeave(true)}
                    className="flex items-center gap-1 text-sm font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg transition-colors"
                  >
                    <Plus size={16} /> Add Leave
                  </button>
                )}
              </div>

              {isAddingLeave && (
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 mb-4 animate-in slide-in-from-top-2">
                  <div className="grid grid-cols-2 gap-4 mb-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">Start Date</label>
                      <input
                        type="date"
                        value={newLeaveStart}
                        onChange={(e) => setNewLeaveStart(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">End Date</label>
                      <input
                        type="date"
                        value={newLeaveEnd}
                        onChange={(e) => setNewLeaveEnd(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                      />
                    </div>
                  </div>
                  <div className="mb-4">
                    <label className="block text-xs font-bold text-slate-500 mb-1">
                      Reason (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Annual Leave"
                      value={newLeaveReason}
                      onChange={(e) => setNewLeaveReason(e.target.value)}
                      className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => setIsAddingLeave(false)}
                      className="px-4 py-2 text-sm font-bold text-slate-500 hover:text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSaveLeave}
                      disabled={!newLeaveStart || !newLeaveEnd}
                      className="px-4 py-2 text-sm font-bold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                    >
                      Save Dates
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {blackoutDates.length === 0 ? (
                  <p className="text-sm text-slate-400 py-4 text-center border-2 border-dashed border-slate-100 rounded-xl">
                    No upcoming leave scheduled.
                  </p>
                ) : (
                  blackoutDates.map((leave, i) => (
                    <div
                      key={i}
                      className="flex justify-between items-center p-3 border border-slate-100 bg-slate-50 rounded-xl"
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-700">
                          {new Date(leave.start).toLocaleDateString()} -{' '}
                          {new Date(leave.end).toLocaleDateString()}
                        </p>
                        <p className="text-xs text-slate-500">{leave.reason}</p>
                      </div>
                      <button
                        onClick={() => handleDeleteLeave(leave.id)}
                        className="p-2 text-red-400 hover:bg-red-50 hover:text-red-600 rounded-lg transition-colors"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // DESKTOP VIEW: ADMIN OVERVIEW
  // ============================================================================
  const displayAllocPct =
    stats.assignedUnits > 0 && stats.allocationPercentage === 0
      ? '<1%'
      : `${stats.allocationPercentage}%`;

  return (
    <div className="p-8 space-y-8 h-full overflow-y-auto">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">RTO Overview</h1>
        <p className="text-slate-500">Academic resource allocation and delivery status.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-4">
            <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
              <TrendingUp size={24} />
            </div>
            {stats.allocationPercentage >= 100 ? (
              <span className="bg-green-100 text-green-700 text-xs font-bold px-2 py-1 rounded-full">
                Complete
              </span>
            ) : (
              <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2 py-1 rounded-full">
                In Progress
              </span>
            )}
          </div>
          <div>
            <h3 className="text-slate-500 text-xs font-bold uppercase tracking-wider">
              Total Allocation
            </h3>
            <div className="text-3xl font-bold text-slate-800 mt-1">{displayAllocPct}</div>
            <div className="text-slate-400 text-sm mt-1">
              {stats.assignedUnits} / {stats.totalUnitsRequired} units assigned
            </div>
            <div className="w-full bg-slate-100 h-2 rounded-full mt-3 overflow-hidden">
              <div
                className="bg-blue-600 h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(stats.allocationPercentage, stats.assignedUnits > 0 ? 2 : 0)}%`
                }}
              ></div>
            </div>
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-4">
            <div className="p-3 bg-purple-50 text-purple-600 rounded-xl">
              <GraduationCap size={24} />
            </div>
          </div>
          <div>
            <h3 className="text-slate-500 text-xs font-bold uppercase tracking-wider">
              Active & Planned
            </h3>
            <div className="text-3xl font-bold text-slate-800 mt-1">{stats.activeCohorts}</div>
            <div className="text-slate-400 text-sm mt-1">Cohorts in pipeline</div>
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-4">
            <div className="p-3 bg-orange-50 text-orange-600 rounded-xl">
              <Users size={24} />
            </div>
          </div>
          <div>
            <h3 className="text-slate-500 text-xs font-bold uppercase tracking-wider">
              Staff Utilization
            </h3>
            <div className="text-3xl font-bold text-slate-800 mt-1">{stats.staffUtilization}%</div>
            <div className="text-slate-400 text-sm mt-1">Trainers with active classes</div>
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-4">
            <div className="p-3 bg-green-50 text-green-600 rounded-xl">
              <Calendar size={24} />
            </div>
          </div>
          <div>
            <h3 className="text-slate-500 text-xs font-bold uppercase tracking-wider">Total Staff</h3>
            <div className="text-3xl font-bold text-slate-800 mt-1">{stats.totalTeachers}</div>
            <div className="text-slate-400 text-sm mt-1">Registered in system</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col h-[320px]">
          <div className="flex justify-between items-center mb-5">
            <h3 className="font-bold text-slate-800 flex items-center gap-2">
              <Bell className="text-blue-600" size={20} /> Action Required
            </h3>
          </div>
          <div className="flex-1 overflow-y-auto pr-2 space-y-3 custom-scrollbar">
            {alerts.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-slate-400">
                <CheckCircle2 size={40} className="mb-3 text-emerald-400" />
                <p className="font-medium text-slate-600">All systems green.</p>
              </div>
            ) : (
              alerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`p-3.5 rounded-xl border text-sm flex gap-3 items-start ${
                    alert.type === 'error'
                      ? 'bg-red-50 border-red-100 text-red-800'
                      : 'bg-amber-50 border-amber-100 text-amber-800'
                  }`}
                >
                  <AlertTriangle
                    size={18}
                    className={`shrink-0 mt-0.5 ${
                      alert.type === 'error' ? 'text-red-500' : 'text-amber-500'
                    }`}
                  />
                  <span className="font-medium leading-relaxed">{alert.message}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col h-[320px]">
          <div className="flex justify-between items-center mb-6">
            <h3 className="font-bold text-slate-800">Trainer Workload</h3>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="text-xs font-bold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Active Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 overflow-y-auto pr-2 space-y-4 custom-scrollbar">
            {trainerWorkload.length === 0 ? (
              <div className="text-center text-slate-400 py-8">No active workload data.</div>
            ) : (
              trainerWorkload.map((trainer) => (
                <div key={trainer.id} className="flex items-center gap-4">
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold shrink-0 shadow-sm"
                    style={{ backgroundColor: trainer.color || '#3b82f6' }}
                  >
                    {trainer.name.charAt(0)}
                  </div>
                  <div className="flex-1">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-sm font-bold text-slate-700">{trainer.name}</span>
                      <span className="text-xs font-medium text-slate-500">
                        {trainer.allocatedHours} / {trainer.maxHours} hrs
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          trainer.capacityMetric > 100
                            ? 'bg-red-500'
                            : trainer.capacityMetric > 85
                            ? 'bg-orange-500'
                            : 'bg-blue-500'
                        }`}
                        style={{ width: `${Math.min(trainer.capacityMetric, 100)}%` }}
                      ></div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};