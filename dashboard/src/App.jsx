import React, { useState, useEffect, useRef } from 'react';
import { 
  Flame, Plus, Trash2, ArrowLeft, RefreshCw, Globe, Key, 
  Terminal, Shield, FileText, CheckCircle2, AlertTriangle, 
  ExternalLink, GitBranch, Clock, Code, Play
} from 'lucide-react';

const API_BASE = 'http://localhost:3000/api';
const PROXY_BASE = 'http://localhost:8080';

export default function App() {
  const [view, setView] = useState('dashboard'); // 'dashboard' | 'site-details'
  const [sites, setSites] = useState([]);
  const [selectedSite, setSelectedSite] = useState(null);
  const [activeTab, setActiveTab] = useState('deploys'); // 'deploys' | 'env' | 'domains'
  const [deploys, setDeploys] = useState([]);
  const [envVars, setEnvVars] = useState([]);
  const [customDomains, setCustomDomains] = useState([]);
  
  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showLogModal, setShowLogModal] = useState(false);
  const [activeLogDeploy, setActiveLogDeploy] = useState(null);
  
  // Form States
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteRepo, setNewSiteRepo] = useState('');
  const [newSiteBranch, setNewSiteBranch] = useState('main');
  const [newSiteBuild, setNewSiteBuild] = useState('npm run build');
  const [newSitePublish, setNewSitePublish] = useState('dist');
  
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvVal, setNewEnvVal] = useState('');
  const [newDomainName, setNewDomainName] = useState('');
  
  // Logs
  const [logs, setLogs] = useState('');
  const [logStatus, setLogStatus] = useState('');
  
  // Loading & Error States
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  // Timers
  const logPollIntervalRef = useRef(null);

  // Load sites initially
  useEffect(() => {
    fetchSites();
    const interval = setInterval(fetchSites, 6000);
    return () => clearInterval(interval);
  }, []);

  // Poll logs if log modal is active and deployment is building
  useEffect(() => {
    if (showLogModal && activeLogDeploy && selectedSite) {
      fetchLogs(selectedSite.id, activeLogDeploy.id);
      
      if (['pending', 'building'].includes(activeLogDeploy.status)) {
        logPollIntervalRef.current = setInterval(() => {
          fetchLogs(selectedSite.id, activeLogDeploy.id);
        }, 1500);
      }
    } else {
      if (logPollIntervalRef.current) {
        clearInterval(logPollIntervalRef.current);
      }
    }
    
    return () => {
      if (logPollIntervalRef.current) clearInterval(logPollIntervalRef.current);
    };
  }, [showLogModal, activeLogDeploy, selectedSite]);

  const fetchSites = async () => {
    try {
      const res = await fetch(`${API_BASE}/sites`);
      if (!res.ok) throw new Error('Failed to fetch sites.');
      const data = await res.json();
      setSites(data);
      
      // If we are looking at a specific site, update its selected details too
      if (selectedSite) {
        const updatedSite = data.find(s => s.id === selectedSite.id);
        if (updatedSite) {
          setSelectedSite(updatedSite);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateSite = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/sites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newSiteName,
          repo_url: newSiteRepo,
          production_branch: newSiteBranch,
          build_command: newSiteBuild,
          publish_dir: newSitePublish
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create site.');
      
      // Trigger initial build automatically
      await fetch(`${API_BASE}/sites/${data.id}/deploys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: newSiteBranch })
      });
      
      // Reset form
      setNewSiteName('');
      setNewSiteRepo('');
      setNewSiteBranch('main');
      setNewSiteBuild('npm run build');
      setNewSitePublish('dist');
      setShowCreateModal(false);
      
      fetchSites();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSite = async (siteId, e) => {
    e.stopPropagation();
    if (!confirm('Are you absolutely sure you want to delete this site and all its deployments?')) return;
    try {
      const res = await fetch(`${API_BASE}/sites/${siteId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete site.');
      fetchSites();
      if (selectedSite && selectedSite.id === siteId) {
        setView('dashboard');
        setSelectedSite(null);
      }
    } catch (err) {
      alert(err.message);
    }
  };

  const navigateToSite = async (site) => {
    setSelectedSite(site);
    setView('site-details');
    setActiveTab('deploys');
    fetchSiteMetadata(site.id);
  };

  const fetchSiteMetadata = async (siteId) => {
    try {
      // Fetch deploys
      const deploysRes = await fetch(`${API_BASE}/sites/${siteId}/deploys`);
      const deploysData = await deploysRes.json();
      setDeploys(deploysData);

      // Fetch envs
      const envsRes = await fetch(`${API_BASE}/sites/${siteId}/env`);
      const envsData = await envsRes.json();
      setEnvVars(envsData);

      // Fetch domains
      const domainsRes = await fetch(`${API_BASE}/sites/${siteId}/domains`);
      const domainsData = await domainsRes.json();
      setCustomDomains(domainsData);
    } catch (err) {
      console.error('Error fetching site metadata:', err);
    }
  };

  const handleManualDeploy = async () => {
    if (!selectedSite) return;
    try {
      const res = await fetch(`${API_BASE}/sites/${selectedSite.id}/deploys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: selectedSite.production_branch })
      });
      if (!res.ok) throw new Error('Failed to trigger build');
      fetchSiteMetadata(selectedSite.id);
      fetchSites();
    } catch (err) {
      alert(err.message);
    }
  };

  const fetchLogs = async (siteId, deployId) => {
    try {
      const res = await fetch(`${API_BASE}/sites/${siteId}/deploys/${deployId}/logs`);
      const data = await res.json();
      setLogs(data.logs);
      setLogStatus(data.status);
      
      // Update local deploy object status in UI list
      setDeploys(prev => prev.map(d => d.id === deployId ? { ...d, status: data.status } : d));
      
      // Stop polling if done
      if (['ready', 'failed'].includes(data.status) && logPollIntervalRef.current) {
        clearInterval(logPollIntervalRef.current);
      }
    } catch (err) {
      console.error('Failed to fetch logs:', err);
    }
  };

  const handleAddEnv = async (e) => {
    e.preventDefault();
    if (!newEnvKey || !newEnvVal) return;
    try {
      const res = await fetch(`${API_BASE}/sites/${selectedSite.id}/env`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: newEnvKey, value: newEnvVal })
      });
      if (!res.ok) throw new Error('Failed to add environment variable.');
      setNewEnvKey('');
      setNewEnvVal('');
      fetchSiteMetadata(selectedSite.id);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleDeleteEnv = async (envId) => {
    try {
      const res = await fetch(`${API_BASE}/sites/${selectedSite.id}/env/${envId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete environment variable.');
      fetchSiteMetadata(selectedSite.id);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleAddDomain = async (e) => {
    e.preventDefault();
    if (!newDomainName) return;
    try {
      const res = await fetch(`${API_BASE}/sites/${selectedSite.id}/domains`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: newDomainName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add custom domain.');
      setNewDomainName('');
      fetchSiteMetadata(selectedSite.id);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleDeleteDomain = async (domainId) => {
    try {
      const res = await fetch(`${API_BASE}/sites/${selectedSite.id}/domains/${domainId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete custom domain.');
      fetchSiteMetadata(selectedSite.id);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleRollback = async (deployId) => {
    if (!confirm('Are you sure you want to rollback production traffic to this deployment? This update is instant.')) return;
    try {
      const res = await fetch(`${API_BASE}/sites/${selectedSite.id}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deploy_id: deployId })
      });
      if (!res.ok) throw new Error('Rollback failed.');
      fetchSiteMetadata(selectedSite.id);
      fetchSites();
    } catch (err) {
      alert(err.message);
    }
  };

  const openLogViewer = (deploy) => {
    setActiveLogDeploy(deploy);
    setLogs('[System] Fetching logs...');
    setLogStatus(deploy.status);
    setShowLogModal(true);
  };

  return (
    <div className="app-container">
      {/* Navbar */}
      <nav className="navbar">
        <div className="nav-brand" style={{ cursor: 'pointer' }} onClick={() => setView('dashboard')}>
          <Flame className="nav-logo" />
          <span>PHOENIX</span>
        </div>
        <div className="nav-actions">
          <button className="btn btn-secondary btn-small" onClick={() => window.open(PROXY_BASE, '_blank')}>
            <Globe size={16} /> Edge Proxy
          </button>
        </div>
      </nav>

      {/* Main Content */}
      <main className="main-content">
        {view === 'dashboard' ? (
          <div>
            <div className="page-header">
              <div>
                <h1 className="page-title">Sites</h1>
                <p className="page-subtitle">Deploy and manage atomic web applications</p>
              </div>
              <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
                <Plus size={18} /> New Site
              </button>
            </div>

            {sites.length === 0 ? (
              <div className="card empty-state">
                <Flame className="empty-icon text-muted" />
                <h2>No sites deployed yet</h2>
                <p>Light the forge by connecting a local repository path or remote GitHub URL.</p>
                <button className="btn btn-primary" style={{ marginTop: '1rem' }} onClick={() => setShowCreateModal(true)}>
                  Create Your First Site
                </button>
              </div>
            ) : (
              <div className="grid-sites">
                {sites.map(site => {
                  const deploy = site.latestDeploy;
                  const active = site.activeDeploy;
                  const displayUrl = `${PROXY_BASE}/?__host=${site.name}.phoenix.local`;
                  
                  return (
                    <div className="card" key={site.id} onClick={() => navigateToSite(site)}>
                      <div className="card-title">
                        {site.name}
                        <span className={`badge badge-${deploy?.status || 'pending'}`}>
                          {deploy?.status || 'no deploys'}
                        </span>
                      </div>
                      
                      <div className="card-repo">
                        <Code size={14} /> {site.repo_url.length > 32 ? '...' + site.repo_url.slice(-28) : site.repo_url}
                      </div>

                      {active ? (
                        <div style={{ fontSize: '0.9rem', display: 'flex', flexDirection: 'column', gap: '0.4rem', color: 'var(--text-secondary)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                            <CheckCircle2 size={14} className="badge-ready" style={{ color: 'var(--color-success)' }} />
                            <span>Active: <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>{active.artifact_id.substring(0, 12)}</span></span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--text-muted)' }}>
                            <GitBranch size={14} />
                            <span>Branch: {site.production_branch}</span>
                          </div>
                        </div>
                      ) : (
                        <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>No production deployment active</p>
                      )}

                      <div className="card-footer" onClick={e => e.stopPropagation()}>
                        <a href={displayUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-small" style={{ display: 'flex', gap: '0.25rem' }}>
                          <ExternalLink size={14} /> Visit Site
                        </a>
                        <button className="btn btn-danger btn-small" onClick={(e) => handleDeleteSite(site.id, e)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Site Details View */
          <div>
            <div style={{ marginBottom: '1.5rem' }}>
              <button className="btn btn-secondary btn-small" onClick={() => setView('dashboard')} style={{ display: 'inline-flex', gap: '0.35rem' }}>
                <ArrowLeft size={16} /> Back to dashboard
              </button>
            </div>

            <div className="page-header" style={{ marginBottom: '2rem' }}>
              <div>
                <h1 className="page-title">{selectedSite.name}</h1>
                <p className="page-subtitle" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.9rem' }}>
                  {selectedSite.repo_url}
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <a href={`${PROXY_BASE}/?__host=${selectedSite.name}.phoenix.local`} target="_blank" rel="noreferrer" className="btn btn-secondary">
                  <ExternalLink size={16} /> Open Production
                </a>
                <button className="btn btn-primary" onClick={handleManualDeploy}>
                  <Play size={16} /> Trigger Deploy
                </button>
              </div>
            </div>

            {/* Site Tabs */}
            <div className="tabs">
              <button className={`tab-btn ${activeTab === 'deploys' ? 'active' : ''}`} onClick={() => setActiveTab('deploys')}>
                <Clock size={16} style={{ marginRight: '0.35rem', verticalAlign: 'text-bottom' }} /> Deploys
              </button>
              <button className={`tab-btn ${activeTab === 'env' ? 'active' : ''}`} onClick={() => setActiveTab('env')}>
                <Key size={16} style={{ marginRight: '0.35rem', verticalAlign: 'text-bottom' }} /> Env Variables
              </button>
              <button className={`tab-btn ${activeTab === 'domains' ? 'active' : ''}`} onClick={() => setActiveTab('domains')}>
                <Globe size={16} style={{ marginRight: '0.35rem', verticalAlign: 'text-bottom' }} /> Custom Domains
              </button>
            </div>

            {/* Tab Contents */}
            <div className="site-details-layout">
              {/* Main Panel */}
              <div style={{ minWidth: 0 }}>
                {activeTab === 'deploys' && (
                  <div className="section-block">
                    <h2 className="section-title">Deployment History</h2>
                    {deploys.length === 0 ? (
                      <p style={{ color: 'var(--text-muted)' }}>No deployments yet.</p>
                    ) : (
                      <div className="deploys-list">
                        {deploys.map(deploy => {
                          const isCurrentActive = selectedSite.activeDeploy && selectedSite.activeDeploy.artifact_id === deploy.artifact_id;
                          const previewUrl = `${PROXY_BASE}/?__host=${deploy.branch}--${selectedSite.name}.phoenix.local`;
                          
                          return (
                            <div className="deploy-item" key={deploy.id}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                                <span className={`badge badge-${deploy.status}`}>
                                  {deploy.status}
                                </span>
                              </div>

                              <div className="deploy-meta">
                                <div className="deploy-commit">
                                  {deploy.commit_message || 'Manual trigger'}
                                </div>
                                <div className="deploy-info">
                                  {deploy.branch} @ {deploy.commit_hash ? deploy.commit_hash.substring(0, 7) : 'N/A'}
                                </div>
                              </div>

                              <div className="deploy-date">
                                {new Date(deploy.created_at).toLocaleString()}
                              </div>

                              <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <button className="btn btn-secondary btn-small" onClick={() => openLogViewer(deploy)}>
                                  <Terminal size={14} /> Logs
                                </button>
                                
                                {deploy.status === 'ready' && (
                                  <>
                                    <button 
                                      className="btn btn-secondary btn-small" 
                                      onClick={() => window.open(previewUrl, '_blank')}
                                      title="Open Branch Deploy Preview"
                                    >
                                      <Globe size={14} /> Preview
                                    </button>
                                    
                                    {!isCurrentActive && deploy.branch === selectedSite.production_branch && (
                                      <button className="btn btn-primary btn-small" onClick={() => handleRollback(deploy.id)}>
                                        <RefreshCw size={14} /> Publish
                                      </button>
                                    )}
                                    {isCurrentActive && (
                                      <span className="badge badge-ready" style={{ fontSize: '0.7rem' }}>Current Production</span>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'env' && (
                  <div className="section-block">
                    <h2 className="section-title">Environment Variables</h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
                      These environment variables are injected into build containers and serverless functions at runtime.
                    </p>
                    
                    <form onSubmit={handleAddEnv} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '1rem', marginBottom: '2rem' }}>
                      <input 
                        type="text" 
                        placeholder="KEY (e.g. VITE_API_URL)" 
                        className="form-control"
                        value={newEnvKey}
                        onChange={e => setNewEnvKey(e.target.value.toUpperCase())}
                      />
                      <input 
                        type="password" 
                        placeholder="VALUE" 
                        className="form-control"
                        value={newEnvVal}
                        onChange={e => setNewEnvVal(e.target.value)}
                      />
                      <button type="submit" className="btn btn-primary">
                        Add Variable
                      </button>
                    </form>

                    {envVars.length === 0 ? (
                      <p style={{ color: 'var(--text-muted)' }}>No environment variables defined.</p>
                    ) : (
                      <div>
                        {envVars.map(env => (
                          <div className="env-row" key={env.id}>
                            <div className="env-key">{env.key}</div>
                            <div className="env-value" title={env.value}>
                              •••••••••••••••• (Encrypted at Rest)
                            </div>
                            <button className="btn btn-danger btn-small" onClick={() => handleDeleteEnv(env.id)}>
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'domains' && (
                  <div className="section-block">
                    <h2 className="section-title">Custom Domains</h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.5rem' }}>
                      Add a custom domain to this site. Point a CNAME record to the Phoenix server IP/domain.
                    </p>
                    
                    <form onSubmit={handleAddDomain} style={{ display: 'flex', gap: '1rem', marginBottom: '2rem' }}>
                      <input 
                        type="text" 
                        placeholder="myapp.com" 
                        className="form-control"
                        style={{ flex: 1 }}
                        value={newDomainName}
                        onChange={e => setNewDomainName(e.target.value.toLowerCase().trim())}
                      />
                      <button type="submit" className="btn btn-primary">
                        Map Domain
                      </button>
                    </form>

                    {customDomains.length === 0 ? (
                      <p style={{ color: 'var(--text-muted)' }}>No custom domains mapped yet.</p>
                    ) : (
                      <div>
                        {customDomains.map(dom => {
                          const customUrl = `http://localhost:8080/?__host=${dom.domain}`;
                          return (
                            <div className="domain-row" key={dom.id}>
                              <div className="domain-name">
                                <Globe size={16} className="badge-ready" style={{ color: 'var(--color-success)' }} />
                                {dom.domain}
                              </div>
                              <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <a href={customUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-small">
                                  <ExternalLink size={14} /> Test
                                </a>
                                <button className="btn btn-danger btn-small" onClick={() => handleDeleteDomain(dom.id)}>
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sidebar Info */}
              <div>
                <div className="section-block">
                  <h2 className="section-title">Settings</h2>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.9rem' }}>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Production Branch</span>
                      <p style={{ fontWeight: 600 }}>{selectedSite.production_branch}</p>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Build Command</span>
                      <pre style={{ background: 'rgba(0,0,0,0.2)', padding: '0.5rem', borderRadius: '4px', fontSize: '0.8rem', marginTop: '0.25rem', overflowX: 'auto' }}>
                        {selectedSite.build_command}
                      </pre>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Publish Directory</span>
                      <p style={{ fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: '0.85rem' }}>
                        /{selectedSite.publish_dir}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* CREATE SITE MODAL */}
      {showCreateModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h2 className="modal-title">
              Create New Site
              <button className="modal-close" onClick={() => setShowCreateModal(false)}>×</button>
            </h2>
            
            <form onSubmit={handleCreateSite}>
              {error && (
                <div style={{ padding: '0.75rem', backgroundColor: 'var(--color-danger-bg)', border: '1px solid rgba(239, 68, 68, 0.2)', color: 'var(--color-danger)', borderRadius: '6px', marginBottom: '1rem', fontSize: '0.9rem' }}>
                  {error}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Site Name</label>
                <input 
                  type="text" 
                  required 
                  className="form-control" 
                  placeholder="my-awesome-app"
                  value={newSiteName}
                  onChange={e => setNewSiteName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Git Path / Repository URL</label>
                <input 
                  type="text" 
                  required 
                  className="form-control" 
                  placeholder="C:\my-projects\mysite or https://github.com/user/repo"
                  value={newSiteRepo}
                  onChange={e => setNewSiteRepo(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Branch</label>
                <input 
                  type="text" 
                  required 
                  className="form-control" 
                  placeholder="main"
                  value={newSiteBranch}
                  onChange={e => setNewSiteBranch(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div className="form-group">
                  <label className="form-label">Build Command</label>
                  <input 
                    type="text" 
                    className="form-control" 
                    placeholder="npm run build"
                    value={newSiteBuild}
                    onChange={e => setNewSiteBuild(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Publish Directory</label>
                  <input 
                    type="text" 
                    className="form-control" 
                    placeholder="dist"
                    value={newSitePublish}
                    onChange={e => setNewSitePublish(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreateModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? 'Creating...' : 'Deploy Site'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LOG VIEWER MODAL */}
      {showLogModal && activeLogDeploy && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '800px', width: '90%' }}>
            <h2 className="modal-title">
              Build Logs: {activeLogDeploy.id.substring(0, 11)}
              <button className="modal-close" onClick={() => setShowLogModal(false)}>×</button>
            </h2>

            <div className="logs-panel">
              <div className="logs-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Terminal size={14} />
                  <span>Deployment status:</span>
                  <span className={`badge badge-${logStatus}`} style={{ fontSize: '0.65rem' }}>
                    {logStatus}
                  </span>
                </div>
                {['pending', 'building'].includes(logStatus) && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    <RefreshCw size={12} className="badge-building" /> Streaming live...
                  </span>
                )}
              </div>
              <div className="logs-body">
                {logs || '[System] Awaiting log buffers...'}
              </div>
            </div>

            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setShowLogModal(false)}>
                Close Viewer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
