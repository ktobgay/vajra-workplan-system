'use client';

// PMS settings, tracking and HR matrix for Admin / Director — taken from the
// PMS tab of the friend's admin panel. Settings are saved with
// PUT /api/pms/settings; everything else comes from /api/pms.
import { useCallback, useEffect, useState } from 'react';
import ExcelJS from 'exceljs';
import { Download } from 'lucide-react';
import { formatDateTime12h } from '@/lib/format';
import { DEFAULT_PMS_CONFIG, computePmsMatrixAnalysis, computeWeightedPmsMetrics, formatTierLabel, getDefaultAssessmentPeriod, getDefaultDueDateForPeriod, normalizeCriteriaList, type PmsConfig } from '@/lib/pms';

const darkInp: React.CSSProperties = {
  background: 'var(--bg-card)',
  color: 'var(--text-main)',
  border: '1px solid var(--border-strong)',
  borderRadius: 8,
  padding: '8px 11px',
  fontSize: 13,
  width: '100%',
  boxSizing: 'border-box',
};

const glassCard: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 14,
  padding: 16,
  boxShadow: 'var(--shadow)',
};

export default function PmsAdminPanel() {
  const [data, setData] = useState<{ orgNodesList: { id: string; name: string; type: string }[]; users: { id: string; name: string; designation: string | null; systemRole: string }[] }>({ orgNodesList: [], users: [] });
  const [toast, setToast] = useState('');
  const [saving, setSaving] = useState('');
  const [newCritTier, setNewCritTier] = useState<'BELOW' | 'ABOVE'>('BELOW');
  const [newCritTitle, setNewCritTitle] = useState('');
  const [newCritDesc, setNewCritDesc] = useState('');
  const [newCritWeight, setNewCritWeight] = useState('10');
  const [pmsCfg, setPmsCfg] = useState<PmsConfig>(DEFAULT_PMS_CONFIG);
  const [pmsSubjects, setPmsSubjects] = useState<any[]>([]);
  const [pmsNewEmpName, setPmsNewEmpName] = useState('');
  const [pmsNewEmpDesig, setPmsNewEmpDesig] = useState('');
  const [pmsAssignSubjectKey, setPmsAssignSubjectKey] = useState('');
  const [pmsTransferTargets, setPmsTransferTargets] = useState<Record<string, string>>({});
  const [pmsAdminPeriod, setPmsAdminPeriod] = useState(() => getDefaultAssessmentPeriod());
  const [pmsAvailablePeriods, setPmsAvailablePeriods] = useState<string[]>([]);
  const [pmsAssessorReminders, setPmsAssessorReminders] = useState<any[]>([]);
  const [pmsNotifyDueDate, setPmsNotifyDueDate] = useState(() => getDefaultDueDateForPeriod(getDefaultAssessmentPeriod()));
  const [pmsNotifyMsg, setPmsNotifyMsg] = useState('');
  const [pmsAssessments, setPmsAssessments] = useState<any[]>([]);
  const [pmsDeptAssessors, setPmsDeptAssessors] = useState<any[]>([]);
  const [pmsAuditView, setPmsAuditView] = useState<'COMPLETION' | 'AUDIT'>('COMPLETION');
  const [pmsTrackSearch, setPmsTrackSearch] = useState('');
  const [pmsTrackDept, setPmsTrackDept] = useState('ALL');
  const [pmsTrackTier, setPmsTrackTier] = useState<'ALL' | 'BELOW_SUPERVISOR' | 'ABOVE_SUPERVISOR'>('ALL');
  const [pmsTrackStatus, setPmsTrackStatus] = useState<'ALL' | 'COMPLETED' | 'PARTIAL' | 'PENDING'>('ALL');
  const [pmsTrackAssessor, setPmsTrackAssessor] = useState('ALL');
  const [pmsTrackGrade, setPmsTrackGrade] = useState('ALL');
  const [pmsSubTab, setPmsSubTab] = useState<'CRITERIA' | 'ASSESSORS' | 'TRACKING' | 'MATRIX_HR'>('CRITERIA');
  const [pmsHrFollowups, setPmsHrFollowups] = useState<any[]>([]);
  const [pmsMatrixCatFilter, setPmsMatrixCatFilter] = useState('ALL');
  const [showPmsMatrixLogic, setShowPmsMatrixLogic] = useState(false);
  const [pmsSelectedAssessorId, setPmsSelectedAssessorId] = useState('');
  const [pmsAssessorEmpSearch, setPmsAssessorEmpSearch] = useState('');
  const [pmsNewAssessorUserId, setPmsNewAssessorUserId] = useState('');
  const [pmsAssessorUserSearch, setPmsAssessorUserSearch] = useState('');
  const [pmsAssessorDropdownOpen, setPmsAssessorDropdownOpen] = useState(false);
  const [pmsActiveFollowup, setPmsActiveFollowup] = useState<any | null>(null);
  const [pmsHrStatusInput, setPmsHrStatusInput] = useState('IN_PROGRESS');
  const [pmsHrDecisionInput, setPmsHrDecisionInput] = useState('Training Scheduled');
  const [pmsHrOwnerInput, setPmsHrOwnerInput] = useState('');
  const [pmsHrTargetDateInput, setPmsHrTargetDateInput] = useState('');
  const [pmsHrActionInput, setPmsHrActionInput] = useState('');
  const [pmsHrNoteInput, setPmsHrNoteInput] = useState('');
  const [pmsHrWeekLabelInput, setPmsHrWeekLabelInput] = useState('');
  const [pmsHrWeekProgressInput, setPmsHrWeekProgressInput] = useState('On Track');
  const [pmsHrWeekNoteInput, setPmsHrWeekNoteInput] = useState('');
  const [pmsEmpSearch, setPmsEmpSearch] = useState('');
  const [pmsEmpSrcDept, setPmsEmpSrcDept] = useState('ALL');
  const [pmsEmpKindFilter, setPmsEmpKindFilter] = useState<'ALL' | 'USER' | 'WORKER' | 'DRIVER'>('ALL');
  const [pmsEmpDesigFilter, setPmsEmpDesigFilter] = useState('ALL');
  const [pmsEmpSelected, setPmsEmpSelected] = useState<string[]>([]);
  const [pmsDeptCurrSearch, setPmsDeptCurrSearch] = useState('');
  const [pmsDeptCurrSelected, setPmsDeptCurrSelected] = useState<string[]>([]);
  const [pmsBulkTargetDept, setPmsBulkTargetDept] = useState('');
  const [pmsRulesOpen, setPmsRulesOpen] = useState(false);
  const [pmsExportOpen, setPmsExportOpen] = useState(false);
  const [pmsExpFormat, setPmsExpFormat] = useState<'excel' | 'pdf'>('excel');
  const [pmsExpExcelStyle, setPmsExpExcelStyle] = useState<'consolidated' | 'multisheet'>('consolidated');

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  };

  // Settings, people, marks, reminders and HR follow-ups for the month.
  // The saved settings are only taken on the first load, so edits in progress
  // are not overwritten by the refresh.
  const [cfgLoaded, setCfgLoaded] = useState(false);
  const loadPmsSubjects = useCallback(async () => {
    const res = await fetch(`/api/pms?period=${encodeURIComponent(pmsAdminPeriod)}`, { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      setPmsSubjects(Array.isArray(d.subjects) ? d.subjects : []);
      setPmsAssessments(Array.isArray(d.assessments) ? d.assessments : []);
      setPmsDeptAssessors(Array.isArray(d.deptAssessorsDisplay) ? d.deptAssessorsDisplay : []);
      setPmsAvailablePeriods(Array.isArray(d.availablePeriods) ? d.availablePeriods : []);
      setPmsHrFollowups(Array.isArray(d.hrFollowups) ? d.hrFollowups : []);
      setPmsAssessorReminders(Array.isArray(d.assessorReminders) ? d.assessorReminders : []);
      setData({ orgNodesList: Array.isArray(d.orgNodesList) ? d.orgNodesList : [], users: Array.isArray(d.users) ? d.users : [] });
      if (d.config) {
        setCfgLoaded((loaded) => {
          if (!loaded) {
            setPmsCfg({
              ...DEFAULT_PMS_CONFIG,
              ...d.config,
              belowCriteria: normalizeCriteriaList(d.config.belowCriteria, DEFAULT_PMS_CONFIG.belowCriteria),
              aboveCriteria: normalizeCriteriaList(d.config.aboveCriteria, DEFAULT_PMS_CONFIG.aboveCriteria),
            });
          }
          return true;
        });
      }
    }
  }, [pmsAdminPeriod]);

  useEffect(() => {
    void loadPmsSubjects();
    const sync = () => {
      if (document.visibilityState === 'visible') void loadPmsSubjects();
    };
    const timer = setInterval(sync, 30000);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [loadPmsSubjects]);

  async function saveSetting(key: 'pms_config', value: PmsConfig, label: string) {
    setSaving(key);
    const res = await fetch('/api/pms/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value }),
    }).finally(() => setSaving(''));
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      if (d.config) setPmsCfg({ ...DEFAULT_PMS_CONFIG, ...d.config });
      flash(`${label} saved`);
      await loadPmsSubjects();
    } else {
      flash(d.error || 'Could not save');
    }
  }

  return (
    <div className="pms-admin">
      {toast && <div className="pms-admin-toast">{toast}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ ...glassCard, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>PMS — Performance Management Configuration</h3>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Rating scale is Out of 4 (1 to 4, decimals allowed). Manage Professional, Technical &amp; Operational and Supervisor &amp; Management criteria, and Department-wise Assessors.</div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setPmsRulesOpen(true)}
                    style={{ background: 'var(--bg-subtle)', color: 'var(--warning)', border: '1px solid var(--border)', padding: '7px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Marking Rules (1–4)
                  </button>
                  <button
                    type="button"
                    disabled={saving === 'pms_config'}
                    onClick={() => void saveSetting('pms_config', pmsCfg, 'PMS Configuration')}
                    style={{ background: 'var(--color-primary-green)', color: '#fff', border: 0, padding: '8px 16px', borderRadius: 8, fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}
                  >
                    {saving === 'pms_config' ? 'Saving…' : 'Save PMS Config'}
                  </button>
                </div>
              </div>

              {/* PMS Sub-Sections Bar */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 10, padding: 8 }}>
                {[
                  { id: 'CRITERIA' as const, label: '1. Rating Scale & Criteria' },
                  { id: 'ASSESSORS' as const, label: `2. Assessors & Employees (${pmsSubjects.length})` },
                  { id: 'TRACKING' as const, label: `3. Tracking & Audit (${pmsAssessments.length})` },
                  { id: 'MATRIX_HR' as const, label: `4. Matrix & HR Follow-Up (${pmsHrFollowups.length})` },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setPmsSubTab(st.id)}
                    style={{
                      background: pmsSubTab === st.id ? 'linear-gradient(135deg, var(--color-primary-green), var(--color-dark-forest))' : 'var(--bg-card)',
                      color: pmsSubTab === st.id ? '#fff' : 'var(--text-main)',
                      border: pmsSubTab === st.id ? '1px solid var(--color-primary-green)' : '1px solid var(--border)',
                      borderRadius: 8,
                      padding: '8px 14px',
                      fontWeight: 800,
                      fontSize: 12.5,
                      cursor: 'pointer',
                    }}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              {pmsSubTab === 'CRITERIA' && (
              <>
              {/* Rating Scale */}
              <div style={{ ...glassCard, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <b style={{ fontSize: 14 }}>Rating Scale (Max Marks per Criterion)</b>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>All criteria must be rated out of 4 (1 to 4, decimal points allowed).</div>
                </div>
                <span style={{
                  background: 'var(--green-50)',
                  color: 'var(--color-primary-green)',
                  border: '1px solid var(--green-100)',
                  borderRadius: 8,
                  padding: '7px 14px',
                  fontWeight: 800,
                  fontSize: 12.5,
                }}>
                  Out of 4
                </span>
              </div>

              {/* Add Criterion Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newCritTitle.trim()) return;
                  const w = Math.max(0, Math.min(100, Number(newCritWeight) || 0));
                  const item = { id: `c_${Date.now()}`, title: newCritTitle.trim(), description: newCritDesc.trim(), weightage: w };
                  if (newCritTier === 'BELOW') {
                    setPmsCfg({ ...pmsCfg, belowCriteria: [...pmsCfg.belowCriteria, item] });
                  } else {
                    setPmsCfg({ ...pmsCfg, aboveCriteria: [...pmsCfg.aboveCriteria, item] });
                  }
                  setNewCritTitle('');
                  setNewCritDesc('');
                  setNewCritWeight('10');
                  flash('Criterion added — click Save PMS Config to persist');
                }}
                style={{ ...glassCard, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, alignItems: 'center' }}
              >
                <select value={newCritTier} onChange={(e) => setNewCritTier(e.target.value as any)} style={darkInp}>
                  <option value="BELOW">Professional, Technical &amp; Operational</option>
                  <option value="ABOVE">Supervisor &amp; Management</option>
                </select>
                <input type="text" placeholder="Criterion Title *" required value={newCritTitle} onChange={(e) => setNewCritTitle(e.target.value)} style={darkInp} />
                <input type="text" placeholder="Description (optional)" value={newCritDesc} onChange={(e) => setNewCritDesc(e.target.value)} style={darkInp} />
                <input type="number" min={0} max={100} step={0.5} placeholder="Weightage %" value={newCritWeight} onChange={(e) => setNewCritWeight(e.target.value)} style={darkInp} title="Weightage (%)" />
                <button type="submit" style={{ background: 'var(--color-primary-green)', color: '#fff', border: 0, borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>
                  + Add Criterion
                </button>
              </form>

              {/* Criteria Lists */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
                {[
                  { key: 'belowCriteria' as const, label: 'Professional, Technical & Operational', accent: 'var(--color-dark-forest)' },
                  { key: 'aboveCriteria' as const, label: 'Supervisor & Management', accent: 'var(--color-soft-clay)' },
                ].map((grp) => {
                  const totalWeight = pmsCfg[grp.key].reduce((s, x) => s + (Number(x.weightage) || 0), 0);
                  return (
                    <div key={grp.key} style={{ ...glassCard, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <h4 style={{ margin: 0, fontSize: 14.5, color: grp.accent }}>{grp.label} ({pmsCfg[grp.key].length})</h4>
                        <span style={{
                          fontSize: 11.5,
                          fontWeight: 800,
                          padding: '3px 8px',
                          borderRadius: 99,
                          background: Math.abs(totalWeight - 100) < 0.01 ? 'var(--green-50)' : 'var(--gold-50)',
                          color: Math.abs(totalWeight - 100) < 0.01 ? 'var(--color-primary-green)' : 'var(--warning)',
                        }}>
                          Total Weight: {Number(totalWeight.toFixed(1))}%
                        </span>
                      </div>
                      {pmsCfg[grp.key].map((c, idx) => (
                        <div key={c.id} style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: 9, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1 }}>
                            <b>{idx + 1}. {c.title}</b>
                            {c.description && <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{c.description}</div>}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={c.weightage ?? 0}
                              onChange={(e) => {
                                const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                setPmsCfg({
                                  ...pmsCfg,
                                  [grp.key]: pmsCfg[grp.key].map((x) => (x.id === c.id ? { ...x, weightage: val } : x)),
                                });
                              }}
                              style={{ ...darkInp, width: 64, padding: '4px 6px', fontSize: 12, textAlign: 'right' }}
                              title="Weightage %"
                            />
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>%</span>
                            <button
                              type="button"
                              onClick={() => setPmsCfg({ ...pmsCfg, [grp.key]: pmsCfg[grp.key].filter((x) => x.id !== c.id) })}
                              style={{ background: 'var(--danger-bg)', color: 'var(--danger)', border: '1px solid #ecc3c3', borderRadius: 6, padding: '4px 8px', fontSize: 11, cursor: 'pointer' }}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>

              </>
              )}

              {pmsSubTab === 'ASSESSORS' && (() => {
                const assessorMap = pmsCfg.assessorSubjects || {};
                const designatedList = Array.isArray(pmsCfg.designatedAssessors) ? pmsCfg.designatedAssessors : [];
                // Include any legacy assessorSubjects keys if not yet in designatedAssessors
                const designatedIds = new Set(designatedList.map((d) => d.userId));
                const allDesignated = [
                  ...designatedList,
                  ...Object.keys(assessorMap)
                    .filter((uid) => !designatedIds.has(uid) && (assessorMap[uid] || []).length > 0)
                    .map((uid) => ({ userId: uid, departmentId: '' })),
                ];

                const configuredAssessors = allDesignated.map((d) => {
                  const sub = pmsSubjects.find((s) => s.subjectId === d.userId || `${s.subjectKind}:${s.subjectId}` === d.userId);
                  const u = (data.users || []).find((x: any) => x.id === d.userId);
                  const dept = (data.orgNodesList || []).find((n: any) => n.id === d.departmentId);
                  const count = (assessorMap[d.userId] || []).length;
                  return {
                    id: d.userId,
                    name: sub?.name || u?.name || d.userId,
                    designation: sub?.designation || u?.designation || '',
                    departmentId: d.departmentId,
                    departmentName: dept?.name || sub?.departmentName || 'Management',
                    count,
                  };
                });

                const activeAssessorId = configuredAssessors.some((c) => c.id === pmsSelectedAssessorId)
                  ? pmsSelectedAssessorId
                  : configuredAssessors[0]?.id || '';
                const assignedKeys = new Set<string>(activeAssessorId ? assessorMap[activeAssessorId] || [] : []);
                const q = pmsAssessorEmpSearch.trim().toLowerCase();
                // Who can be put under an assessor: users (management / staff),
                // technicians and drivers.
                const filteredSubjects = pmsSubjects.filter((s) => {
                  if (!(s.subjectKind === 'USER' || s.subjectKind === 'DRIVER' || (s.subjectKind === 'WORKER' && s.category === 'TECHNICIAN'))) return false;
                  if (s.subjectKind === 'USER' && s.subjectId === activeAssessorId) return false;
                  if (!q) return true;
                  return `${s.name} ${s.designation} ${s.departmentName} ${s.subjectKind}`.toLowerCase().includes(q);
                });
                const sortedSubjects = [...filteredSubjects].sort((a, b) => {
                  const aIn = assignedKeys.has(`${a.subjectKind}:${a.subjectId}`) ? 1 : 0;
                  const bIn = assignedKeys.has(`${b.subjectKind}:${b.subjectId}`) ? 1 : 0;
                  return bIn - aIn;
                });
                const activeAssessorObj = configuredAssessors.find((c) => c.id === activeAssessorId);

                return (
                  <div style={{ ...glassCard, display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <h4 style={{ margin: 0, fontSize: 15 }}>Assessors &amp; Employees</h4>
                      </div>
                      <button
                        type="button"
                        disabled={saving === 'pms_config'}
                        onClick={() => void saveSetting('pms_config', pmsCfg, 'Assessor Setup')}
                        style={{ background: 'var(--color-primary-green)', color: '#fff', border: 0, borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}
                      >
                        {saving === 'pms_config' ? 'Saving…' : 'Save Assessors & Teams'}
                      </button>
                    </div>

                    {/* Step 1: Designate an Employee as an Assessor */}
                    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <b style={{ fontSize: 13.5, color: 'var(--color-dark-forest)' }}>1. Search &amp; Make a User an Assessor</b>
                      {(() => {
                        const aq = pmsAssessorUserSearch.trim().toLowerCase();
                        // Only users (management / staff) can be assessors.
                        const userSubjects = pmsSubjects.filter((s) => s.subjectKind === 'USER');
                        const matchingEmployees = userSubjects.filter((s) =>
                          !aq ? true : `${s.name} ${s.designation || ''} ${s.departmentName || ''}`.toLowerCase().includes(aq)
                        );
                        return (
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                            <div style={{ flex: '1 1 260px', position: 'relative' }}>
                              <label style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>Search &amp; Select User ({userSubjects.length})</label>
                              <input
                                type="text"
                                placeholder="Type a user's name…"
                                value={pmsAssessorUserSearch}
                                onFocus={() => setPmsAssessorDropdownOpen(true)}
                                onBlur={() => setTimeout(() => setPmsAssessorDropdownOpen(false), 150)}
                                onChange={(e) => {
                                  setPmsAssessorUserSearch(e.target.value);
                                  setPmsNewAssessorUserId('');
                                  setPmsAssessorDropdownOpen(true);
                                }}
                                style={darkInp}
                              />
                              {pmsAssessorDropdownOpen && (
                                <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 4, zIndex: 30, background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 8, maxHeight: 220, overflowY: 'auto', boxShadow: 'var(--shadow)' }}>
                                  {matchingEmployees.length === 0 ? (
                                    <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-muted)' }}>No matching employee</div>
                                  ) : (
                                    matchingEmployees.map((s) => (
                                      <button
                                        key={`${s.subjectKind}:${s.subjectId}`}
                                        type="button"
                                        onMouseDown={(e) => {
                                          e.preventDefault();
                                          setPmsNewAssessorUserId(s.subjectId);
                                          setPmsAssessorUserSearch(`${s.name} (${s.designation || s.departmentName})`);
                                          setPmsAssessorDropdownOpen(false);
                                        }}
                                        style={{
                                          display: 'block',
                                          width: '100%',
                                          textAlign: 'left',
                                          padding: '7px 10px',
                                          background: s.subjectId === pmsNewAssessorUserId ? 'var(--green-50)' : 'transparent',
                                          border: 0,
                                          borderBottom: '1px solid var(--border)',
                                          color: 'var(--text-main)',
                                          fontSize: 12,
                                          cursor: 'pointer',
                                        }}
                                      >
                                        <b>{s.name}</b> <span style={{ color: 'var(--text-muted)' }}>({s.designation} · {s.departmentName})</span>
                                      </button>
                                    ))
                                  )}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={!pmsNewAssessorUserId}
                              onClick={() => {
                                if (!pmsNewAssessorUserId) return;
                                const nextList = [
                                  ...allDesignated.filter((d) => d.userId !== pmsNewAssessorUserId),
                                  { userId: pmsNewAssessorUserId, departmentId: '' },
                                ];
                                setPmsCfg({ ...pmsCfg, designatedAssessors: nextList });
                                setPmsSelectedAssessorId(pmsNewAssessorUserId);
                                setPmsNewAssessorUserId('');
                                setPmsAssessorUserSearch('');
                              }}
                              style={{
                                background: pmsNewAssessorUserId ? 'var(--color-primary-green)' : 'var(--bg-subtle)',
                                color: pmsNewAssessorUserId ? '#fff' : 'var(--text-muted)',
                                border: 0,
                                borderRadius: 8,
                                padding: '8px 14px',
                                fontWeight: 800,
                                fontSize: 12,
                                cursor: pmsNewAssessorUserId ? 'pointer' : 'not-allowed',
                              }}
                            >
                              + Make Assessor
                            </button>
                          </div>
                        );
                      })()}

                      {configuredAssessors.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                          {configuredAssessors.map((ca) => (
                            <div
                              key={ca.id}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 10px',
                                borderRadius: 99,
                                fontSize: 11.5,
                                background: ca.id === activeAssessorId ? 'var(--green-50)' : 'var(--bg-subtle)',
                                border: ca.id === activeAssessorId ? '1px solid var(--color-primary-green)' : '1px solid var(--border)',
                                color: ca.id === activeAssessorId ? 'var(--color-dark-forest)' : 'var(--text-main)',
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => setPmsSelectedAssessorId(ca.id)}
                                style={{ background: 'none', border: 0, color: 'inherit', fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: 11.5 }}
                              >
                                {ca.name} · {ca.departmentName} ({ca.count} staff)
                              </button>
                              <button
                                type="button"
                                title="Remove Assessor"
                                onClick={() => {
                                  const nextDesignated = allDesignated.filter((d) => d.userId !== ca.id);
                                  const nextSubjects = { ...(pmsCfg.assessorSubjects || {}) };
                                  delete nextSubjects[ca.id];
                                  setPmsCfg({ ...pmsCfg, designatedAssessors: nextDesignated, assessorSubjects: nextSubjects });
                                  if (activeAssessorId === ca.id) setPmsSelectedAssessorId('');
                                }}
                                style={{ background: 'none', border: 0, color: 'var(--danger)', fontWeight: 800, cursor: 'pointer', padding: '0 2px', fontSize: 13 }}
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Step 2: Search & Multi-Select Employees for the selected Assessor */}
                    {activeAssessorId ? (
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <b style={{ fontSize: 13.5, color: 'var(--color-dark-forest)' }}>
                            2. Assign Employees under {activeAssessorObj?.name} ({activeAssessorObj?.departmentName}) — {assignedKeys.size} selected
                          </b>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            <input
                              type="text"
                              placeholder="Search employee name, dept, designation…"
                              value={pmsAssessorEmpSearch}
                              onChange={(e) => setPmsAssessorEmpSearch(e.target.value)}
                              style={{ ...darkInp, width: 250, padding: '6px 10px', fontSize: 12 }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = Array.from(new Set([...assignedKeys, ...filteredSubjects.map((s) => `${s.subjectKind}:${s.subjectId}`)]));
                                setPmsCfg({ ...pmsCfg, assessorSubjects: { ...(pmsCfg.assessorSubjects || {}), [activeAssessorId]: next } });
                              }}
                              style={{ background: 'var(--bg-subtle)', color: 'var(--text-main)', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                            >
                              Select All Filtered ({filteredSubjects.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPmsCfg({ ...pmsCfg, assessorSubjects: { ...(pmsCfg.assessorSubjects || {}), [activeAssessorId]: [] } });
                              }}
                              style={{ background: 'var(--bg-subtle)', color: 'var(--text-muted)', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 11.5, cursor: 'pointer' }}
                            >
                              Clear All
                            </button>
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 6, maxHeight: 300, overflowY: 'auto' }}>
                          {sortedSubjects.map((s) => {
                            const key = `${s.subjectKind}:${s.subjectId}`;
                            const checked = assignedKeys.has(key);
                            return (
                              <label
                                key={key}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 8,
                                  padding: '7px 10px',
                                  borderRadius: 8,
                                  cursor: 'pointer',
                                  fontSize: 12,
                                  background: checked ? 'var(--green-50)' : 'var(--bg-subtle)',
                                  border: checked ? '1px solid var(--color-primary-green)' : '1px solid var(--border)',
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = new Set(assignedKeys);
                                    if (e.target.checked) next.add(key);
                                    else next.delete(key);
                                    setPmsCfg({
                                      ...pmsCfg,
                                      assessorSubjects: { ...(pmsCfg.assessorSubjects || {}), [activeAssessorId]: Array.from(next) },
                                    });
                                  }}
                                />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, color: checked ? 'var(--color-primary-green)' : 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {s.name}
                                  </div>
                                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {s.designation} · {s.departmentName}
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })()}

              {pmsSubTab === 'TRACKING' && (
              /* PMS Tracking, Completion & Marks Audit Log */
              (() => {
                const deptAssessorsMap = new Map<string, Array<{ id: string; name: string }>>();
                for (const da of pmsDeptAssessors) {
                  deptAssessorsMap.set(da.orgNodeId, Array.isArray(da.assessors) ? da.assessors : []);
                }
                const assessBySub = new Map<string, any[]>();
                for (const a of pmsAssessments) {
                  const k = `${a.subjectKind}:${a.subjectId}`;
                  const list = assessBySub.get(k) || [];
                  list.push(a);
                  assessBySub.set(k, list);
                }
                const uniqueDepts = Array.from(new Set(pmsSubjects.map((s) => s.departmentName))).sort();
                const uniqueAssessors = Array.from(
                  new Map<string, string>(
                    [
                      ...pmsAssessments.map((a): [string, string] => [String(a.assessorId), String(a.assessorName || 'Assessor')]),
                      ...pmsDeptAssessors.flatMap((d: any) => (d.assessors || []).map((x: any): [string, string] => [String(x.id), String(x.name || 'Assessor')])),
                    ]
                  ).entries()
                );

                const completionRows = pmsSubjects.map((s) => {
                  const key = `${s.subjectKind}:${s.subjectId}`;
                  const doneList = assessBySub.get(key) || [];
                  const assignedRaw = deptAssessorsMap.get(s.departmentId) || [];
                  // Assessor cannot assess themselves
                  const assigned = assignedRaw.filter((x) => !(s.subjectKind === 'USER' && x.id === s.subjectId));
                  const doneIds = new Set(doneList.map((a) => a.assessorId));
                  const pendingAssessors = assigned.filter((x) => !doneIds.has(x.id));
                  const status: 'COMPLETED' | 'PARTIAL' | 'PENDING' =
                    assigned.length > 0 && pendingAssessors.length === 0
                      ? 'COMPLETED'
                      : doneList.length > 0 && pendingAssessors.length === 0 && assigned.length === 0
                      ? 'COMPLETED'
                      : doneList.length > 0
                      ? 'PARTIAL'
                      : 'PENDING';
                  const effTier = doneList[0]?.tier || s.defaultTier;
                  const avgPct = doneList.length
                    ? Number((doneList.reduce((sum, x) => sum + Number(x.percentage || 0), 0) / doneList.length).toFixed(1))
                    : null;
                  return { s, doneList, assigned, pendingAssessors, status, effTier, avgPct };
                });

                const filteredCompletion = completionRows.filter((row) => {
                  if (pmsTrackDept !== 'ALL' && row.s.departmentName !== pmsTrackDept) return false;
                  if (pmsTrackTier !== 'ALL' && row.effTier !== pmsTrackTier) return false;
                  if (pmsTrackStatus !== 'ALL' && row.status !== pmsTrackStatus) return false;
                  if (pmsTrackAssessor !== 'ALL') {
                    const hasAssessor =
                      row.assigned.some((x) => x.id === pmsTrackAssessor) ||
                      row.doneList.some((x) => x.assessorId === pmsTrackAssessor);
                    if (!hasAssessor) return false;
                  }
                  if (pmsTrackGrade !== 'ALL') {
                    if (!row.doneList.some((x) => x.grade === pmsTrackGrade)) return false;
                  }
                  if (pmsTrackSearch.trim()) {
                    const q = pmsTrackSearch.trim().toLowerCase();
                    const hay = `${row.s.name} ${row.s.designation} ${row.s.departmentName} ${row.assigned.map((x) => x.name).join(' ')} ${row.doneList.map((x) => x.assessorName).join(' ')}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                  }
                  return true;
                });

                const filteredAudit = pmsAssessments.filter((a) => {
                  if (pmsTrackDept !== 'ALL' && a.departmentName !== pmsTrackDept) return false;
                  if (pmsTrackTier !== 'ALL' && a.tier !== pmsTrackTier) return false;
                  if (pmsTrackAssessor !== 'ALL' && a.assessorId !== pmsTrackAssessor) return false;
                  if (pmsTrackGrade !== 'ALL' && a.grade !== pmsTrackGrade) return false;
                  if (pmsTrackSearch.trim()) {
                    const q = pmsTrackSearch.trim().toLowerCase();
                    if (!`${a.subjectName} ${a.assessorName} ${a.departmentName} ${a.designation}`.toLowerCase().includes(q)) return false;
                  }
                  return true;
                });

                const completedCount = completionRows.filter((r) => r.status === 'COMPLETED').length;
                const partialCount = completionRows.filter((r) => r.status === 'PARTIAL').length;
                const pendingCount = completionRows.filter((r) => r.status === 'PENDING').length;

                return (
                  <div style={{ ...glassCard, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <h4 style={{ margin: 0, fontSize: 15.5, color: 'var(--color-primary-green)' }}>PMS Assessment Tracking &amp; Audit Log (Admin Only)</h4>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          Complete audit of marks awarded by each assessor, timestamps, completed reviews, and pending assessments.
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        {pmsAvailablePeriods.length > 0 && (
                          <select
                            value={pmsAdminPeriod}
                            onChange={(e) => setPmsAdminPeriod(e.target.value)}
                            style={{ ...darkInp, width: 155 }}
                            title="Saved monthly archives"
                          >
                            {pmsAvailablePeriods.map((m) => (
                              <option key={m} value={m}>Saved: {m}</option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowPmsMatrixLogic((v) => !v)}
                          style={{ background: showPmsMatrixLogic ? 'var(--green-50)' : 'var(--bg-subtle)', color: 'var(--color-dark-forest)', border: '1px solid var(--green-100)', borderRadius: 8, padding: '8px 12px', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}
                        >
                          {showPmsMatrixLogic ? 'Hide Matrix Logic' : 'Matrix Logic & Rules (256+)'}
                        </button>
                        <input
                          type="month"
                          value={pmsAdminPeriod}
                          onChange={(e) => setPmsAdminPeriod(e.target.value)}
                          style={{ ...darkInp, width: 150 }}
                        />
                        <button
                          type="button"
                          onClick={() => setPmsAuditView('COMPLETION')}
                          style={{
                            background: pmsAuditView === 'COMPLETION' ? 'var(--color-primary-green)' : 'var(--bg-subtle)',
                            color: pmsAuditView === 'COMPLETION' ? '#fff' : 'var(--text-main)',
                            border: '1px solid var(--border)',
                            borderRadius: 8,
                            padding: '7px 12px',
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: 'pointer',
                          }}
                        >
                          Completion &amp; Pending ({completionRows.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setPmsAuditView('AUDIT')}
                          style={{
                            background: pmsAuditView === 'AUDIT' ? 'var(--color-primary-green)' : 'var(--bg-subtle)',
                            color: pmsAuditView === 'AUDIT' ? '#fff' : 'var(--text-main)',
                            border: '1px solid var(--border)',
                            borderRadius: 8,
                            padding: '7px 12px',
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: 'pointer',
                          }}
                        >
                          Marks Audit Log ({pmsAssessments.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setPmsExportOpen(true)}
                          style={{
                            background: 'linear-gradient(135deg, var(--color-primary-green), var(--color-dark-forest))',
                            color: '#fff',
                            border: 0,
                            borderRadius: 8,
                            padding: '7px 12px',
                            fontWeight: 800,
                            fontSize: 12,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <Download size={13} /> Export Anonymous Report ({filteredCompletion.length})
                        </button>
                      </div>
                    </div>

                    {/* Pending Assessors — Single & Bulk Notify */}
                    {(() => {
                      const pendingByAssessor = new Map<string, { assessorId: string; assessorName: string; pendingCount: number; depts: Set<string> }>();
                      for (const row of completionRows) {
                        for (const p of row.pendingAssessors) {
                          const cur = pendingByAssessor.get(p.id) || { assessorId: p.id, assessorName: p.name, pendingCount: 0, depts: new Set<string>() };
                          cur.pendingCount += 1;
                          cur.depts.add(row.s.departmentName);
                          pendingByAssessor.set(p.id, cur);
                        }
                      }
                      const pendingAssessors = Array.from(pendingByAssessor.values()).sort((a, b) => b.pendingCount - a.pendingCount);
                      const reminderByAssessor = new Map(pmsAssessorReminders.map((r: any) => [r.assessorId, r]));

                      const sendNotify = async (items: Array<{ assessorId: string; assessorName: string; pendingCount: number }>) => {
                        if (items.length === 0) return;
                        const res = await fetch('/api/pms', {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'NOTIFY_ASSESSORS',
                            period: pmsAdminPeriod,
                            dueDate: pmsNotifyDueDate || getDefaultDueDateForPeriod(pmsAdminPeriod),
                            message: pmsNotifyMsg,
                            items,
                          }),
                        });
                        if (res.ok) {
                          flash(`Notified ${items.length} assessor(s) on their left PMS tab`);
                          await loadPmsSubjects();
                        }
                      };

                      return (
                        <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                            <div>
                              <b style={{ fontSize: 13, color: 'var(--warning)' }}>Pending Assessors — Notify on PMS Tab ({pendingAssessors.length})</b>
                              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Assessment window: 1st–10th of next month. Notify individual assessors or bulk-notify all pending assessors.</div>
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                              <input
                                type="date"
                                value={pmsNotifyDueDate}
                                onChange={(e) => setPmsNotifyDueDate(e.target.value)}
                                style={{ ...darkInp, width: 145 }}
                                title="Complete before date"
                              />
                              <input
                                type="text"
                                placeholder="Optional custom reminder message…"
                                value={pmsNotifyMsg}
                                onChange={(e) => setPmsNotifyMsg(e.target.value)}
                                style={{ ...darkInp, width: 220 }}
                              />
                              <button
                                type="button"
                                disabled={pendingAssessors.length === 0}
                                onClick={() => void sendNotify(pendingAssessors.map((p) => ({ assessorId: p.assessorId, assessorName: p.assessorName, pendingCount: p.pendingCount })))}
                                style={{ background: pendingAssessors.length ? 'var(--color-warm-gold)' : 'var(--bg-subtle)', color: pendingAssessors.length ? '#fff' : 'var(--text-muted)', border: 0, borderRadius: 8, padding: '7px 12px', fontWeight: 800, fontSize: 12, cursor: pendingAssessors.length ? 'pointer' : 'not-allowed' }}
                              >
                                Bulk Notify All ({pendingAssessors.length})
                              </button>
                            </div>
                          </div>
                          {pendingAssessors.length > 0 && (
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              {pendingAssessors.map((pa) => {
                                const rem = reminderByAssessor.get(pa.assessorId);
                                return (
                                  <div key={pa.assessorId} style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border)', borderRadius: 8, padding: '7px 10px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                                    <div>
                                      <b>{pa.assessorName}</b> <span style={{ color: 'var(--warning)' }}>({pa.pendingCount} pending)</span>
                                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                                        {Array.from(pa.depts).join(', ')}
                                        {rem && <span style={{ color: 'var(--color-primary-green)' }}> · Notified (Due {rem.dueDate})</span>}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void sendNotify([{ assessorId: pa.assessorId, assessorName: pa.assessorName, pendingCount: pa.pendingCount }])}
                                      style={{ background: 'var(--bg-subtle)', color: 'var(--warning)', border: '1px solid var(--border-strong)', borderRadius: 6, padding: '4px 9px', fontWeight: 700, fontSize: 11, cursor: 'pointer' }}
                                    >
                                      {rem ? 'Re-Notify' : 'Notify'}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {pmsExportOpen && (
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--color-primary-green)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <div>
                            <b style={{ color: 'var(--color-primary-green)', fontSize: 13.5 }}>Admin-Only Anonymous Report Export ({pmsAdminPeriod})</b>
                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Exports {filteredCompletion.length} filtered employee(s). Assessor names are strictly omitted.</div>
                          </div>
                          <button type="button" onClick={() => setPmsExportOpen(false)} style={{ background: 'var(--bg-subtle)', color: 'var(--text-main)', border: '1px solid var(--border)', borderRadius: 6, padding: '4px 10px', fontSize: 11.5, cursor: 'pointer' }}>Close</button>
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                          <select value={pmsExpFormat} onChange={(e) => setPmsExpFormat(e.target.value as 'excel' | 'pdf')} style={{ ...darkInp, width: 170 }}>
                            <option value="excel">Excel (.xlsx)</option>
                            <option value="pdf">PDF (Printable)</option>
                          </select>
                          {pmsExpFormat === 'excel' && (
                            <select value={pmsExpExcelStyle} onChange={(e) => setPmsExpExcelStyle(e.target.value as 'consolidated' | 'multisheet')} style={{ ...darkInp, width: 220 }}>
                              <option value="consolidated">Consolidated Table (1 Sheet)</option>
                              <option value="multisheet">Employee-Wise Breakdown (Multi-Sheet)</option>
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              const maxScale = pmsCfg.maxRating || 4;
                              const getSummary = (row: typeof filteredCompletion[number]) => {
                                const recs = row.doneList;
                                const critList = row.effTier === 'ABOVE_SUPERVISOR' ? pmsCfg.aboveCriteria : pmsCfg.belowCriteria;
                                if (recs.length === 0) {
                                  return { critList, weightedScore: null as number | null, percentage: null as number | null, grade: 'Pending', wordRating: '-', recommendation: '-', matrixCategory: 'Pending', lacking: '-', training: '-', remarks: '' };
                                }
                                const avgScores: Record<string, number> = {};
                                for (const c of critList) {
                                  const vals = recs.map((r) => r.scores?.[c.id]).filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
                                  if (vals.length > 0) avgScores[c.id] = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
                                }
                                const m = computeWeightedPmsMetrics(avgScores, critList, maxScale);
                                const mx = computePmsMatrixAnalysis(avgScores, critList, maxScale);
                                return {
                                  critList,
                                  weightedScore: m.totalScore,
                                  percentage: m.percentage,
                                  grade: m.grade,
                                  wordRating: m.wordRating,
                                  recommendation: m.recommendation,
                                  matrixCategory: mx.category,
                                  lacking: mx.lackingAreas.join(', ') || 'None',
                                  training: mx.trainingPlan.join(' | ') || mx.actionNext,
                                  remarks: recs.map((r) => r.remarks).filter(Boolean).join(' | '),
                                };
                              };
                              if (pmsExpFormat === 'excel') {
                                const wb = new ExcelJS.Workbook();
                                if (pmsExpExcelStyle === 'consolidated') {
                                  const ws = wb.addWorksheet(`PMS_${pmsAdminPeriod}`);
                                  const cols = ['Period', 'Employee Name', 'Designation', 'Department', 'Employee Group', 'Assessments Count', `Weighted Score (/${maxScale})`, 'Percentage %', 'Grade', 'Word Rating', 'Recommendation', 'Matrix Category', 'Where Lacking', 'Recommended Training / Action', 'Anonymous Remarks'];
                                  ws.addRow(cols);
                                  ws.getRow(1).font = { bold: true };
                                  for (const row of filteredCompletion) {
                                    const sum = getSummary(row);
                                    ws.addRow([
                                      pmsAdminPeriod,
                                      row.s.name,
                                      row.s.designation,
                                      row.s.departmentName,
                                      formatTierLabel(row.effTier),
                                      row.doneList.length,
                                      sum.weightedScore ?? '',
                                      sum.percentage ?? '',
                                      sum.grade,
                                      sum.wordRating,
                                      sum.recommendation,
                                      sum.matrixCategory,
                                      sum.lacking,
                                      sum.training,
                                      sum.remarks,
                                    ]);
                                  }
                                  cols.forEach((_, idx) => { ws.getColumn(idx + 1).width = idx >= 11 ? 28 : idx === 1 || idx === 3 || idx === 4 ? 24 : 18; });
                                } else {
                                  const usedNames = new Set<string>();
                                  for (const row of filteredCompletion) {
                                    const sum = getSummary(row);
                                    const base = row.s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 26) || 'Employee';
                                    let sheetName = base;
                                    let n = 2;
                                    while (usedNames.has(sheetName)) sheetName = `${base.slice(0, 22)}_${n++}`;
                                    usedNames.add(sheetName);
                                    const ws = wb.addWorksheet(sheetName);
                                    ws.addRow(['CONFIDENTIAL PMS PERFORMANCE REPORT (ASSESSOR ANONYMOUS)']);
                                    ws.getRow(1).font = { bold: true, size: 13 };
                                    ws.addRow(['Period', pmsAdminPeriod, 'Department', row.s.departmentName]);
                                    ws.addRow(['Employee', row.s.name, 'Designation', row.s.designation]);
                                    ws.addRow(['Employee Group', formatTierLabel(row.effTier), 'Weighted Score', sum.weightedScore !== null ? `${sum.weightedScore} / ${maxScale} (${sum.percentage}%)` : 'Pending']);
                                    ws.addRow(['Word Rating', sum.wordRating, 'Recommendation', sum.recommendation]);
                                    ws.addRow([]);
                                    ws.addRow(['#', 'Criterion', 'Weightage %', 'Assessor 1', 'Assessor 2', 'Assessor 3', 'Average', 'Weighted']);
                                    ws.getRow(7).font = { bold: true };
                                    sum.critList.forEach((c, idx) => {
                                      const r1 = row.doneList[0]?.scores?.[c.id];
                                      const r2 = row.doneList[1]?.scores?.[c.id];
                                      const r3 = row.doneList[2]?.scores?.[c.id];
                                      const valid = [r1, r2, r3].filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
                                      const avg = valid.length ? Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2)) : '';
                                      const wVal = typeof avg === 'number' ? Number(((avg * (Number(c.weightage) || 0)) / 100).toFixed(3)) : '';
                                      ws.addRow([idx + 1, c.title, `${c.weightage}%`, r1 ?? '-', r2 ?? '-', r3 ?? '-', avg, wVal]);
                                    });
                                    ws.addRow([]);
                                    ws.addRow(['Anonymous Remarks', sum.remarks || 'None']);
                                    [6, 32, 14, 13, 13, 13, 13, 13].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
                                  }
                                }
                                const buf = await wb.xlsx.writeBuffer();
                                const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `vajra_pms_anonymous_${pmsAdminPeriod}.xlsx`;
                                a.click();
                                URL.revokeObjectURL(url);
                              } else {
                                const rowsHtml = filteredCompletion.map((row, idx) => {
                                  const sum = getSummary(row);
                                  return `<tr><td>${idx + 1}</td><td><b>${row.s.name}</b><br/><small>${row.s.designation}</small></td><td>${row.s.departmentName}</td><td>${formatTierLabel(row.effTier)}</td><td>${row.doneList.length}</td><td><b>${sum.weightedScore !== null ? `${sum.weightedScore} / ${maxScale}` : '-'}</b></td><td>${sum.percentage !== null ? `${sum.percentage}%` : '-'}</td><td>${sum.wordRating}</td><td>${sum.recommendation}</td></tr>`;
                                }).join('');
                                const w = window.open('', '_blank', 'width=1000,height=720');
                                if (w) {
                                  w.document.write(`<!doctype html><html><head><title>PMS Anonymous Report ${pmsAdminPeriod}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#0f172a}h1{margin:0 0 4px;font-size:18px}.meta{font-size:12px;color:#475569;margin-bottom:14px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #cbd5e1;padding:7px 8px;text-align:left}th{background:#0f172a;color:#fff}tr:nth-child(even){background:#f8fafc}</style></head><body><h1>VAJRA INFRATECH — CONFIDENTIAL PMS REPORT (ASSESSOR ANONYMOUS)</h1><div class="meta">Period: <b>${pmsAdminPeriod}</b> · Records: <b>${filteredCompletion.length}</b> · Assessor Identities: <b>Protected / Omitted</b></div><table><thead><tr><th>#</th><th>Employee</th><th>Department</th><th>Employee Group</th><th>Rounds</th><th>Weighted Score</th><th>%</th><th>Rating</th><th>Recommendation</th></tr></thead><tbody>${rowsHtml}</tbody></table><script>setTimeout(()=>window.print(),250);</script></body></html>`);
                                  w.document.close();
                                }
                              }
                              setPmsExportOpen(false);
                            }}
                            style={{ background: 'var(--color-primary-green)', color: '#fff', border: 0, borderRadius: 8, padding: '8px 16px', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                          >
                            Download {pmsExpFormat.toUpperCase()}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* KPI Summary */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Total Staff</div>
                        <div style={{ fontSize: 20, fontWeight: 800 }}>{completionRows.length}</div>
                      </div>
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--color-primary-green)' }}>Completed (All Done)</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--color-primary-green)' }}>{completedCount}</div>
                      </div>
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--warning)' }}>Partial (In Progress)</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--warning)' }}>{partialCount}</div>
                      </div>
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--danger)' }}>Pending (0 Done)</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--danger)' }}>{pendingCount}</div>
                      </div>
                      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--color-dark-forest)' }}>Marks Entries</div>
                        <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--color-dark-forest)' }}>{pmsAssessments.length}</div>
                      </div>
                    </div>

                    {/* Advance Filters */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 8, background: 'var(--bg-card)', padding: 10, borderRadius: 8, border: '1px solid var(--border)' }}>
                      <input
                        type="text"
                        placeholder="Search employee or assessor…"
                        value={pmsTrackSearch}
                        onChange={(e) => setPmsTrackSearch(e.target.value)}
                        style={darkInp}
                      />
                      <select value={pmsTrackDept} onChange={(e) => setPmsTrackDept(e.target.value)} style={darkInp}>
                        <option value="ALL">All Departments</option>
                        {uniqueDepts.map((d) => <option key={d} value={d}>{d}</option>)}
                      </select>
                      <select value={pmsTrackTier} onChange={(e) => setPmsTrackTier(e.target.value as any)} style={darkInp}>
                        <option value="ALL">All Employee Groups</option>
                        <option value="BELOW_SUPERVISOR">Professional, Technical &amp; Operational</option>
                        <option value="ABOVE_SUPERVISOR">Supervisor &amp; Management</option>
                      </select>
                      <select value={pmsTrackAssessor} onChange={(e) => setPmsTrackAssessor(e.target.value)} style={darkInp}>
                        <option value="ALL">All Assessors</option>
                        {uniqueAssessors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                      </select>
                      <select value={pmsTrackStatus} onChange={(e) => setPmsTrackStatus(e.target.value as any)} style={darkInp}>
                        <option value="ALL">All Completion Status</option>
                        <option value="COMPLETED">Completed</option>
                        <option value="PARTIAL">Partial (In Progress)</option>
                        <option value="PENDING">Pending</option>
                      </select>
                      <select value={pmsTrackGrade} onChange={(e) => setPmsTrackGrade(e.target.value)} style={darkInp}>
                        <option value="ALL">All Grades</option>
                        <option value="Outstanding">Outstanding</option>
                        <option value="Exceeds Expectations">Exceeds Expectations</option>
                        <option value="Meets Expectations">Meets Expectations</option>
                        <option value="Needs Improvement">Needs Improvement</option>
                        <option value="Unsatisfactory">Unsatisfactory</option>
                      </select>
                    </div>

                    {pmsAuditView === 'COMPLETION' ? (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-muted)' }}>
                              <th style={{ padding: 8 }}>Employee</th>
                              <th style={{ padding: 8 }}>Department</th>
                              <th style={{ padding: 8 }}>Status</th>
                              <th style={{ padding: 8 }}>Marked by (Completed)</th>
                              <th style={{ padding: 8 }}>Pending Assessors</th>
                              <th style={{ padding: 8 }}>Avg Score</th>
                              <th style={{ padding: 8 }}>Matrix Category &amp; Training</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredCompletion.map((row) => {
                              const critList = row.effTier === 'ABOVE_SUPERVISOR' ? pmsCfg.aboveCriteria : pmsCfg.belowCriteria;
                              const avgScores: Record<string, number> = {};
                              if (row.doneList.length > 0) {
                                for (const c of critList) {
                                  const vals = row.doneList.map((r) => r.scores?.[c.id]).filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
                                  if (vals.length > 0) avgScores[c.id] = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
                                }
                              }
                              const mx = row.doneList.length > 0 ? computePmsMatrixAnalysis(avgScores, critList, pmsCfg.maxRating || 4) : null;
                              return (
                              <tr key={`${row.s.subjectKind}:${row.s.subjectId}`} style={{ borderBottom: '1px solid var(--border)' }}>
                                <td style={{ padding: 8 }}>
                                  <b>{row.s.name}</b>
                                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.s.designation}</div>
                                </td>
                                <td style={{ padding: 8 }}>{row.s.departmentName}</td>
                                <td style={{ padding: 8 }}>
                                  <span style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    padding: '2px 8px',
                                    borderRadius: 99,
                                    background: row.status === 'COMPLETED' ? 'var(--green-50)' : row.status === 'PARTIAL' ? 'var(--gold-50)' : 'var(--danger-bg)',
                                    color: row.status === 'COMPLETED' ? 'var(--color-primary-green)' : row.status === 'PARTIAL' ? 'var(--warning)' : 'var(--danger)',
                                  }}>
                                    {row.status}
                                  </span>
                                </td>
                                <td style={{ padding: 8 }}>
                                  {row.doneList.length === 0 ? (
                                    <span style={{ color: 'var(--text-muted)' }}>None yet</span>
                                  ) : (
                                    row.doneList.map((a) => (
                                      <div key={a.id} style={{ fontSize: 11.5, color: 'var(--color-primary-green)' }}>
                                        ✓ <b>{a.assessorName}</b>: {a.totalScore}/{a.maxPossible} ({a.percentage}%) · <span style={{ color: 'var(--text-muted)' }}>{formatDateTime12h(a.updatedAt)}</span>
                                      </div>
                                    ))
                                  )}
                                </td>
                                <td style={{ padding: 8 }}>
                                  {row.assigned.length === 0 ? (
                                    <span style={{ color: 'var(--warning)', fontSize: 11 }}>No Assessor Assigned</span>
                                  ) : row.pendingAssessors.length === 0 ? (
                                    <span style={{ color: 'var(--color-primary-green)', fontSize: 11 }}>All Done</span>
                                  ) : (
                                    row.pendingAssessors.map((p) => (
                                      <div key={p.id} style={{ fontSize: 11.5, color: 'var(--warning)' }}>â³ {p.name}</div>
                                    ))
                                  )}
                                </td>
                                <td style={{ padding: 8, fontWeight: 700 }}>
                                  {row.avgPct !== null ? `${row.avgPct}%` : '—'}
                                </td>
                                <td style={{ padding: 8, maxWidth: 260 }}>
                                  {mx ? (
                                    <details>
                                      <summary style={{ cursor: 'pointer', fontSize: 11.5, fontWeight: 700, color: mx.badgeColor === 'green' ? 'var(--color-primary-green)' : mx.badgeColor === 'red' ? 'var(--danger)' : 'var(--warning)' }}>
                                        {mx.category}
                                      </summary>
                                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4 }}>
                                        {mx.lackingAreas.length > 0 && (
                                          <div style={{ fontSize: 10.5, color: 'var(--danger)' }}>Lacking: {mx.lackingAreas.join(', ')}</div>
                                        )}
                                        {mx.trainingPlan.length > 0 && (
                                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Training: {mx.trainingPlan[0]}</div>
                                        )}
                                        {mx.lackingAreas.length === 0 && mx.trainingPlan.length === 0 && (
                                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{mx.actionNext}</div>
                                        )}
                                      </div>
                                    </details>
                                  ) : (
                                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>Pending</span>
                                  )}
                                </td>
                              </tr>
                              );
                            })}
                            {filteredCompletion.length === 0 && (
                              <tr><td colSpan={7} style={{ padding: 12, color: 'var(--text-muted)' }}>No records match the selected filters.</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-muted)' }}>
                              <th style={{ padding: 8 }}>Assessor (Marked by)</th>
                              <th style={{ padding: 8 }}>Employee (Kisko Diya)</th>
                              <th style={{ padding: 8 }}>Department</th>
                              <th style={{ padding: 8 }}>Score</th>
                              <th style={{ padding: 8 }}>Grade / Rating</th>
                              <th style={{ padding: 8 }}>Kab Diya (Date &amp; Time)</th>
                              <th style={{ padding: 8 }}>Remarks</th>
                              <th style={{ padding: 8 }}>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredAudit.map((a) => (
                              <tr key={a.id} style={{ borderBottom: '1px solid var(--border)' }}>
                                <td style={{ padding: 8 }}><b style={{ color: 'var(--color-dark-forest)' }}>{a.assessorName}</b></td>
                                <td style={{ padding: 8 }}>
                                  <b>{a.subjectName}</b>
                                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{a.designation}</div>
                                </td>
                                <td style={{ padding: 8 }}>{a.departmentName}</td>
                                <td style={{ padding: 8, fontWeight: 700 }}>{a.totalScore} / {a.maxPossible} ({a.percentage}%)</td>
                                <td style={{ padding: 8 }}>
                                  <b>{a.grade}</b>
                                  {a.wordRating && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{a.wordRating} · {a.recommendation}</div>}
                                  {a.matrixCategory && <div style={{ fontSize: 10.5, color: 'var(--color-dark-forest)', marginTop: 2 }}>{a.matrixCategory}</div>}
                                </td>
                                <td style={{ padding: 8, fontSize: 11.5, color: 'var(--text-main)' }}>{formatDateTime12h(a.updatedAt)}</td>
                                <td style={{ padding: 8, fontSize: 11.5, color: 'var(--text-muted)', maxWidth: 230 }}>
                                  <div>{a.remarks || '—'}</div>
                                  {a.criterionRemarks && Object.keys(a.criterionRemarks).length > 0 && (
                                    <div style={{ fontSize: 10.5, color: 'var(--warning)', marginTop: 3 }}>
                                      {Object.entries(a.criterionRemarks).map(([cid, txt]) => `${cid}: ${String(txt)}`).join(' | ')}
                                    </div>
                                  )}
                                </td>
                                <td style={{ padding: 8 }}>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const res = await fetch(`/api/pms?id=${encodeURIComponent(a.id)}&period=${encodeURIComponent(a.period)}`, { method: 'DELETE' });
                                      if (res.ok) {
                                        flash('Assessment record deleted');
                                        await loadPmsSubjects();
                                      }
                                    }}
                                    style={{ background: 'var(--danger-bg)', color: 'var(--danger)', border: '1px solid #ecc3c3', borderRadius: 6, padding: '4px 8px', fontSize: 11, cursor: 'pointer' }}
                                  >
                                    Delete
                                  </button>
                                </td>
                              </tr>
                            ))}
                            {filteredAudit.length === 0 && (
                              <tr><td colSpan={8} style={{ padding: 12, color: 'var(--text-muted)' }}>No submitted marks match the selected filters.</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()
              )}

              {pmsSubTab === 'MATRIX_HR' && (() => {
                const assessBySub = new Map<string, any[]>();
                for (const a of pmsAssessments) {
                  const k = `${a.subjectKind}:${a.subjectId}`;
                  const list = assessBySub.get(k) || [];
                  list.push(a);
                  assessBySub.set(k, list);
                }
                const followupMap = new Map<string, any>(
                  pmsHrFollowups.map((f: any) => [`${f.subjectKind}:${f.subjectId}`, f])
                );

                const matrixRows = pmsSubjects
                  .map((s) => {
                    const key = `${s.subjectKind}:${s.subjectId}`;
                    const recs = assessBySub.get(key) || [];
                    if (recs.length === 0) return null;
                    const effTier = recs[0]?.tier || s.defaultTier;
                    const critList = effTier === 'ABOVE_SUPERVISOR' ? pmsCfg.aboveCriteria : pmsCfg.belowCriteria;
                    const avgScores: Record<string, number> = {};
                    for (const c of critList) {
                      const vals = recs.map((r) => r.scores?.[c.id]).filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
                      if (vals.length > 0) avgScores[c.id] = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
                    }
                    const metrics = computeWeightedPmsMetrics(avgScores, critList, pmsCfg.maxRating || 4);
                    const mx = computePmsMatrixAnalysis(avgScores, critList, pmsCfg.maxRating || 4);
                    const hr = followupMap.get(key) || null;
                    return { s, key, recs, effTier, metrics, mx, hr };
                  })
                  .filter((x): x is NonNullable<typeof x> => x !== null);

                const categories = Array.from(new Set(matrixRows.map((r) => r.mx.category)));
                const filteredMatrix = matrixRows.filter((r) => pmsMatrixCatFilter === 'ALL' || r.mx.category === pmsMatrixCatFilter);

                return (
                  <div style={{ ...glassCard, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <h4 style={{ margin: 0, fontSize: 15.5, color: 'var(--color-dark-forest)' }}>Performance Matrix &amp; HR Action Tracker</h4>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          Review competency categories, assign action plans to HR, and track weekly HR follow-up updates.
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => setShowPmsMatrixLogic((v) => !v)}
                          style={{ background: showPmsMatrixLogic ? 'var(--green-50)' : 'var(--bg-subtle)', color: 'var(--color-dark-forest)', border: '1px solid var(--green-100)', borderRadius: 8, padding: '8px 12px', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}
                        >
                          {showPmsMatrixLogic ? 'Hide Matrix Logic' : 'Matrix Logic & Rules (256+)'}
                        </button>
                        <input
                          type="month"
                          value={pmsAdminPeriod}
                          onChange={(e) => setPmsAdminPeriod(e.target.value)}
                          style={{ ...darkInp, width: 150 }}
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const wb = new ExcelJS.Workbook();
                            const ws = wb.addWorksheet(`Matrix_HR_${pmsAdminPeriod}`);
                            const cols = ['Period', 'Employee', 'Designation', 'Department', 'Employee Group', 'Avg Score %', 'Matrix Category', 'Where Lacking', 'Recommended Training', 'Next Action', 'HR Status', 'HR Action Taken', 'Transferred By'];
                            ws.addRow(cols);
                            ws.getRow(1).font = { bold: true };
                            for (const r of filteredMatrix) {
                              ws.addRow([
                                pmsAdminPeriod,
                                r.s.name,
                                r.s.designation,
                                r.s.departmentName,
                                formatTierLabel(r.effTier),
                                r.metrics.percentage,
                                r.mx.category,
                                r.mx.lackingAreas.join(', ') || 'None',
                                r.mx.trainingPlan.join(' | ') || r.mx.actionNext,
                                r.mx.actionNext,
                                r.hr ? r.hr.hrStatus : 'NOT_TRANSFERRED',
                                r.hr?.hrActionTaken || '',
                                r.hr?.transferredBy || '',
                              ]);
                            }
                            cols.forEach((_, i) => { ws.getColumn(i + 1).width = i >= 6 ? 28 : 20; });
                            const buf = await wb.xlsx.writeBuffer();
                            const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = `vajra_pms_matrix_hr_${pmsAdminPeriod}.xlsx`;
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                          style={{ background: 'linear-gradient(135deg, var(--color-primary-green), var(--color-dark-forest))', color: '#fff', border: 0, borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                          <Download size={13} /> Export Matrix &amp; HR Report ({filteredMatrix.length})
                        </button>
                      </div>
                    </div>

                    {/* Assigned Users for HR Action & Weekly Follow-Up on Website (/pms) */}
                    <div style={{ padding: 12, borderRadius: 10, background: 'rgba(16, 32, 20, 0.45)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <div>
                          <strong style={{ color: 'var(--text-main)', fontSize: 13 }}>Who Can View &quot;HR Action &amp; Weekly Follow-Up&quot; on Website</strong>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            Only users selected below will see the HR Action &amp; Weekly Follow-Up tab on /pms.
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={saving === 'pms_config'}
                          onClick={() => void saveSetting('pms_config', pmsCfg, 'PMS HR Access')}
                          style={{ background: 'var(--color-primary-green)', color: '#fff', border: 0, borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
                        >
                          {saving === 'pms_config' ? 'Saving…' : `Save Access (${(pmsCfg.hrViewerIds || []).length})`}
                        </button>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 110, overflowY: 'auto' }}>
                        {(data.users || []).map((u: any) => {
                          const assigned = (pmsCfg.hrViewerIds || []).includes(u.id);
                          return (
                            <label
                              key={u.id}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '4px 10px',
                                borderRadius: 99,
                                fontSize: 11.5,
                                cursor: 'pointer',
                                background: assigned ? 'var(--green-50)' : 'var(--bg-subtle)',
                                border: assigned ? '1px solid var(--color-primary-green)' : '1px solid var(--border)',
                                color: assigned ? 'var(--color-primary-green)' : 'var(--text-main)',
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={assigned}
                                onChange={(e) => {
                                  const cur = pmsCfg.hrViewerIds || [];
                                  const next = e.target.checked
                                    ? Array.from(new Set([...cur, u.id]))
                                    : cur.filter((id) => id !== u.id);
                                  setPmsCfg({ ...pmsCfg, hrViewerIds: next });
                                }}
                              />
                              {u.name}
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* Category Filter Pills */}
                    {showPmsMatrixLogic && (
                      <div style={{ padding: 14, borderRadius: 10, background: 'rgba(16, 32, 20, 0.45)', border: '1px solid var(--green-100)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <strong style={{ color: 'var(--color-dark-forest)', fontSize: 13.5 }}>
                            PMS Cross-Criteria Matrix Engine (4â´ = 256 Combinations on 4 Criteria · 4â· = 16,384 on 7 Criteria)
                          </strong>
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            Scale 1–4: 3–4 = Strong · 2 = Needs Improvement · 1 = Critical
                          </span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, fontSize: 11.5, color: 'var(--text-main)' }}>
                          <div style={{ padding: 8, borderRadius: 8, background: 'var(--danger-bg)', border: '1px solid #ecc3c3' }}>
                            <b style={{ color: 'var(--danger)' }}>Critical Intervention (PIP)</b>
                            <div>Overall Avg &lt; 2.25 OR 2+ criteria rated 1. Mandatory PIP + HR weekly follow-up.</div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'var(--gold-50)', border: '1px solid #ecd9b3' }}>
                            <b style={{ color: 'var(--warning)' }}>Disciplined · Punctuality Risk</b>
                            <div>Discipline &ge; 3 &amp; Skill Strong, but Punctuality &le; 2. Time/arrival coaching only.</div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'var(--gold-50)', border: '1px solid #ecd9b3' }}>
                            <b style={{ color: 'var(--warning)' }}>Punctual · Conduct Risk</b>
                            <div>Punctuality &ge; 3, but Discipline &le; 2. Behavioral &amp; conduct counselling.</div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'var(--gold-50)', border: '1px solid #ecd9b3' }}>
                            <b style={{ color: 'var(--warning)' }}>Disciplined · Needs Upskilling</b>
                            <div>Conduct &ge; 3, but Job Knowledge / Quality / Planning &le; 2. Technical training.</div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'var(--gold-50)', border: '1px solid #ecd9b3' }}>
                            <b style={{ color: 'var(--warning)' }}>Mixed Profile · Targeted Coaching</b>
                            <div>Mixed gaps across criteria (e.g. [1, 3, 2, 4]). Per-criterion training mapped.</div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 8, background: 'var(--green-50)', border: '1px solid var(--green-100)' }}>
                            <b style={{ color: 'var(--color-primary-green)' }}>Star Performer / High Potential</b>
                            <div>All criteria &ge; 3 (Avg &ge; 3.5 Star / &ge; 3.0 High Potential). Recognition &amp; mentoring.</div>
                          </div>
                        </div>
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => setPmsMatrixCatFilter('ALL')}
                        style={{
                          background: pmsMatrixCatFilter === 'ALL' ? 'var(--color-primary-green)' : 'var(--bg-card)',
                          color: pmsMatrixCatFilter === 'ALL' ? '#fff' : 'var(--text-main)',
                          border: '1px solid var(--border)',
                          borderRadius: 99,
                          padding: '5px 11px',
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        All Evaluated ({matrixRows.length})
                      </button>
                      {categories.map((cat) => {
                        const cnt = matrixRows.filter((r) => r.mx.category === cat).length;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setPmsMatrixCatFilter(cat)}
                            style={{
                              background: pmsMatrixCatFilter === cat ? 'var(--color-primary-green)' : 'var(--bg-card)',
                              color: pmsMatrixCatFilter === cat ? '#fff' : 'var(--text-main)',
                              border: '1px solid var(--border)',
                              borderRadius: 99,
                              padding: '5px 11px',
                              fontSize: 11.5,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            {cat} ({cnt})
                          </button>
                        );
                      })}
                    </div>

                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-muted)' }}>
                            <th style={{ padding: 8 }}>Employee</th>
                            <th style={{ padding: 8 }}>Score</th>
                            <th style={{ padding: 8 }}>Matrix Category</th>
                            <th style={{ padding: 8 }}>Where Lacking &amp; Training Needed</th>
                            <th style={{ padding: 8 }}>HR Status &amp; Action Taken</th>
                            <th style={{ padding: 8 }}>HR Action / Follow-Up</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredMatrix.map((row) => {
                            const catColor = row.mx.badgeColor === 'green' ? 'var(--color-primary-green)' : row.mx.badgeColor === 'red' ? 'var(--danger)' : 'var(--warning)';
                            return (
                              <tr key={row.key} style={{ borderBottom: '1px solid var(--border)' }}>
                                <td style={{ padding: 8 }}>
                                  <b>{row.s.name}</b>
                                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.s.designation} · {row.s.departmentName}</div>
                                </td>
                                <td style={{ padding: 8, fontWeight: 700 }}>
                                  {row.metrics.totalScore}/{row.metrics.maxPossible} ({row.metrics.percentage}%)
                                </td>
                                <td style={{ padding: 8 }}>
                                  <b style={{ color: catColor }}>{row.mx.category}</b>
                                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', maxWidth: 210 }}>{row.mx.summary}</div>
                                </td>
                                <td style={{ padding: 8, maxWidth: 260 }}>
                                  {row.mx.lackingAreas.length > 0 ? (
                                    <div style={{ fontSize: 11, color: 'var(--danger)' }}><b>Lack:</b> {row.mx.lackingAreas.join(', ')}</div>
                                  ) : (
                                    <div style={{ fontSize: 11, color: 'var(--color-primary-green)' }}>No weak areas</div>
                                  )}
                                  <div style={{ fontSize: 11, color: 'var(--text-main)', marginTop: 2 }}>
                                    <b>Plan:</b> {row.mx.trainingPlan[0] || row.mx.actionNext}
                                  </div>
                                </td>
                                <td style={{ padding: 8, maxWidth: 220 }}>
                                  {row.hr ? (
                                    <div>
                                      <span style={{
                                        fontSize: 10.5,
                                        fontWeight: 800,
                                        padding: '2px 7px',
                                        borderRadius: 99,
                                        background: row.hr.hrStatus === 'COMPLETED' ? 'var(--green-50)' : 'var(--gold-50)',
                                        color: row.hr.hrStatus === 'COMPLETED' ? 'var(--color-primary-green)' : 'var(--warning)',
                                      }}>
                                        {row.hr.hrStatus}
                                      </span>
                                      {row.hr.hrActionTaken && (
                                        <div style={{ fontSize: 11, color: 'var(--text-main)', marginTop: 3 }}>{row.hr.hrActionTaken}</div>
                                      )}
                                      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                                        Logs: {(row.hr.followUpLogs || []).length}
                                      </div>
                                    </div>
                                  ) : (
                                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>Not transferred to HR</span>
                                  )}
                                </td>
                                <td style={{ padding: 8 }}>
                                  {!row.hr ? (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const res = await fetch('/api/pms', {
                                          method: 'PUT',
                                          headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({
                                            action: 'TRANSFER_TO_HR',
                                            period: pmsAdminPeriod,
                                            subjectKind: row.s.subjectKind,
                                            subjectId: row.s.subjectId,
                                            subjectName: row.s.name,
                                            designation: row.s.designation,
                                            departmentName: row.s.departmentName,
                                            avgPercentage: row.metrics.percentage,
                                            matrixCategory: row.mx.category,
                                            lackingAreas: row.mx.lackingAreas,
                                            trainingPlan: row.mx.trainingPlan,
                                            actionNext: row.mx.actionNext,
                                          }),
                                        });
                                        if (res.ok) {
                                          flash(`${row.s.name} transferred to HR Department`);
                                          await loadPmsSubjects();
                                        }
                                      }}
                                      style={{ background: 'var(--color-primary-green)', color: '#fff', border: 0, borderRadius: 6, padding: '6px 10px', fontWeight: 800, fontSize: 11, cursor: 'pointer' }}
                                    >
                                      Transfer to HR →
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPmsActiveFollowup(row.hr);
                                        setPmsHrStatusInput(row.hr.hrStatus || 'IN_PROGRESS');
                                        setPmsHrDecisionInput(row.hr.hrDecision || 'Training Scheduled');
                                        setPmsHrOwnerInput(row.hr.hrOwner || '');
                                        setPmsHrTargetDateInput(row.hr.targetDate || '');
                                        setPmsHrActionInput(row.hr.hrActionTaken || '');
                                        setPmsHrNoteInput('');
                                        setPmsHrWeekLabelInput(`Week ${(row.hr.weeklyUpdates || []).length + 1}`);
                                        setPmsHrWeekProgressInput('On Track');
                                        setPmsHrWeekNoteInput('');
                                      }}
                                      style={{ background: 'var(--bg-subtle)', color: 'var(--color-dark-forest)', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontWeight: 700, fontSize: 11, cursor: 'pointer' }}
                                    >
                                      Follow-Up / Weekly ({(row.hr.weeklyUpdates || []).length})
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {filteredMatrix.length === 0 && (
                            <tr><td colSpan={6} style={{ padding: 14, color: 'var(--text-muted)' }}>No evaluated employees for {pmsAdminPeriod} yet.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
    </div>
  );
}
