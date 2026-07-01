const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mime = require('mime-types');

const db = require('./db');
const builder = require('./builder');
const runner = require('./runner');

const PORT_API = process.env.PORT_API || 3000;
const PORT_PROXY = process.env.PORT_PROXY || 8080;

const STORAGE_DIR = path.join(__dirname, '..', '..', 'storage');
const ARTIFACTS_DIR = path.join(STORAGE_DIR, 'artifacts');
const LOGS_DIR = path.join(STORAGE_DIR, 'logs');
const SECRET_KEY_PATH = path.join(STORAGE_DIR, 'secret.key');

// Get or create persistent secret key for encryption
let encryptionKey;
if (fs.existsSync(SECRET_KEY_PATH)) {
  encryptionKey = fs.readFileSync(SECRET_KEY_PATH);
} else {
  encryptionKey = crypto.randomBytes(32);
  fs.writeFileSync(SECRET_KEY_PATH, encryptionKey);
}

// AES-256-GCM Encryption Helpers
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

function decrypt(encryptedText) {
  try {
    const parts = encryptedText.split(':');
    if (parts.length !== 3) return encryptedText; // Fallback for unencrypted old data
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encrypted = parts[2];
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    console.error('Decryption failed, returning raw string:', err.message);
    return encryptedText;
  }
}

// ----------------------------------------------------
// 1. Control Plane API Server (Port 3000)
// ----------------------------------------------------
const apiApp = express();
apiApp.use(cors());
apiApp.use(express.json());

// Serving Dashboard SPA in Production
const DASHBOARD_DIST_DIR = path.join(__dirname, '..', '..', 'dashboard', 'dist');
if (fs.existsSync(DASHBOARD_DIST_DIR)) {
  apiApp.use(express.static(DASHBOARD_DIST_DIR));
}

// GET all sites
apiApp.get('/api/sites', async (req, res) => {
  try {
    const sites = await db.all('SELECT * FROM sites ORDER BY created_at DESC');
    // Map with latest deploy and domain count
    const enrichedSites = await Promise.all(sites.map(async (site) => {
      const latestDeploy = await db.get(
        'SELECT id, branch, status, created_at, commit_hash, commit_message, artifact_id FROM deploys WHERE site_id = ? ORDER BY created_at DESC LIMIT 1',
        [site.id]
      );
      const activeDeploy = await db.get(
        'SELECT id, branch, status, created_at, commit_hash, commit_message, artifact_id FROM deploys WHERE site_id = ? AND branch = ? AND status = "ready" ORDER BY created_at DESC LIMIT 1',
        [site.id, site.production_branch]
      );
      const domains = await db.all('SELECT domain FROM custom_domains WHERE site_id = ?', [site.id]);
      
      return {
        ...site,
        latestDeploy,
        activeDeploy,
        domains: domains.map(d => d.domain)
      };
    }));
    res.json(enrichedSites);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// CREATE a new site
apiApp.post('/api/sites', async (req, res) => {
  const { name, repo_url, production_branch, build_command, publish_dir } = req.body;
  if (!name || !repo_url) {
    return res.status(400).json({ error: 'Name and Repo URL are required.' });
  }
  
  const siteId = 'site-' + crypto.randomBytes(8).toString('hex');
  const prodBranch = production_branch || 'main';
  const buildCmd = build_command || 'npm run build';
  const pubDir = publish_dir || 'dist';
  
  try {
    // Check if name is unique
    const existing = await db.get('SELECT id FROM sites WHERE name = ?', [name]);
    if (existing) {
      return res.status(400).json({ error: `Site name "${name}" is already taken.` });
    }

    await db.run(
      'INSERT INTO sites (id, name, repo_url, production_branch, build_command, publish_dir) VALUES (?, ?, ?, ?, ?, ?)',
      [siteId, name, repo_url, prodBranch, buildCmd, pubDir]
    );
    
    const newSite = await db.get('SELECT * FROM sites WHERE id = ?', [siteId]);
    res.status(201).json(newSite);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET site details
apiApp.get('/api/sites/:id', async (req, res) => {
  try {
    const site = await db.get('SELECT * FROM sites WHERE id = ?', [req.params.id]);
    if (!site) return res.status(404).json({ error: 'Site not found.' });
    
    const activeDeploy = await db.get(
      'SELECT id, branch, status, created_at, commit_hash, commit_message, artifact_id FROM deploys WHERE site_id = ? AND branch = ? AND status = "ready" ORDER BY created_at DESC LIMIT 1',
      [site.id, site.production_branch]
    );
    const domains = await db.all('SELECT id, domain FROM custom_domains WHERE site_id = ?', [site.id]);
    
    res.json({
      ...site,
      activeDeploy,
      domains
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE site
apiApp.delete('/api/sites/:id', async (req, res) => {
  const siteId = req.params.id;
  try {
    const site = await db.get('SELECT * FROM sites WHERE id = ?', [siteId]);
    if (!site) return res.status(404).json({ error: 'Site not found.' });
    
    // Delete from DB (cascade handles child tables)
    await db.run('DELETE FROM sites WHERE id = ?', [siteId]);
    
    // Delete files from storage
    const siteArtifactsPath = path.join(ARTIFACTS_DIR, siteId);
    if (fs.existsSync(siteArtifactsPath)) {
      fs.rmSync(siteArtifactsPath, { recursive: true, force: true });
    }
    
    res.json({ message: `Site "${site.name}" deleted successfully.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET deploys for a site
apiApp.get('/api/sites/:id/deploys', async (req, res) => {
  try {
    const deploys = await db.all(
      'SELECT id, branch, commit_hash, commit_message, status, artifact_id, created_at FROM deploys WHERE site_id = ? ORDER BY created_at DESC',
      [req.params.id]
    );
    res.json(deploys);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// TRIGGER a new deploy
apiApp.post('/api/sites/:id/deploys', async (req, res) => {
  const siteId = req.params.id;
  const { branch } = req.body;
  
  try {
    const site = await db.get('SELECT * FROM sites WHERE id = ?', [siteId]);
    if (!site) return res.status(404).json({ error: 'Site not found.' });
    
    const deployId = 'dep-' + crypto.randomBytes(8).toString('hex');
    const targetBranch = branch || site.production_branch;
    
    await db.run(
      'INSERT INTO deploys (id, site_id, branch, status) VALUES (?, ?, ?, "pending")',
      [deployId, siteId, targetBranch]
    );
    
    // Enqueue build job
    builder.enqueueBuild(deployId);
    
    const deploy = await db.get('SELECT * FROM deploys WHERE id = ?', [deployId]);
    res.status(202).json(deploy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET deploy logs
apiApp.get('/api/sites/:id/deploys/:deployId/logs', async (req, res) => {
  const { deployId } = req.params;
  const logFilePath = path.join(LOGS_DIR, `${deployId}.log`);
  
  try {
    const deploy = await db.get('SELECT status FROM deploys WHERE id = ?', [deployId]);
    if (!deploy) return res.status(404).json({ error: 'Deployment not found.' });
    
    if (fs.existsSync(logFilePath)) {
      const logs = fs.readFileSync(logFilePath, 'utf8');
      res.json({ logs, status: deploy.status });
    } else {
      res.json({ logs: '[System] Log file does not exist yet.', status: deploy.status });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ROLLBACK site
apiApp.post('/api/sites/:id/rollback', async (req, res) => {
  const siteId = req.params.id;
  const { deploy_id } = req.body;
  
  if (!deploy_id) return res.status(400).json({ error: 'Deploy ID is required for rollback.' });
  
  try {
    const site = await db.get('SELECT * FROM sites WHERE id = ?', [siteId]);
    if (!site) return res.status(404).json({ error: 'Site not found.' });
    
    const targetDeploy = await db.get(
      'SELECT id, status, artifact_id, branch FROM deploys WHERE id = ? AND site_id = ?',
      [deploy_id, siteId]
    );
    
    if (!targetDeploy) return res.status(404).json({ error: 'Target deployment not found.' });
    if (targetDeploy.status !== 'ready') {
      return res.status(400).json({ error: `Cannot rollback to deployment with status "${targetDeploy.status}".` });
    }
    
    // Rollback is instant! We just clone the targeted deploy as a new ready deploy
    // to keep history, or update the database mapping.
    const newDeployId = 'dep-' + crypto.randomBytes(8).toString('hex');
    await db.run(
      'INSERT INTO deploys (id, site_id, branch, commit_hash, commit_message, status, artifact_id, logs) VALUES (?, ?, ?, ?, ?, "ready", ?, ?)',
      [
        newDeployId,
        siteId,
        site.production_branch,
        'N/A',
        `Rollback to deploy ${deploy_id.substring(0, 11)}`,
        targetDeploy.artifact_id,
        `[System] Rollback trigger successful. Restored artifact ID: ${targetDeploy.artifact_id}`
      ]
    );
    
    res.json({ message: 'Rollback successful.', active_artifact: targetDeploy.artifact_id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET site environment variables
apiApp.get('/api/sites/:id/env', async (req, res) => {
  try {
    const envs = await db.all('SELECT id, key, value FROM env_vars WHERE site_id = ?', [req.params.id]);
    // Decrypt values at rest before sending to client
    const decryptedEnvs = envs.map(e => ({
      id: e.id,
      key: e.key,
      value: decrypt(e.value)
    }));
    res.json(decryptedEnvs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// SAVE site environment variable
apiApp.post('/api/sites/:id/env', async (req, res) => {
  const siteId = req.params.id;
  const { key, value } = req.body;
  
  if (!key || value === undefined) {
    return res.status(400).json({ error: 'Key and Value are required.' });
  }
  
  try {
    const encryptedVal = encrypt(value);
    const envId = 'env-' + crypto.randomBytes(8).toString('hex');
    
    await db.run(
      'INSERT INTO env_vars (id, site_id, key, value) VALUES (?, ?, ?, ?) ON CONFLICT(site_id, key) DO UPDATE SET value = ?',
      [envId, siteId, key, encryptedVal, encryptedVal]
    );
    res.json({ message: 'Environment variable saved.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE site environment variable
apiApp.delete('/api/sites/:id/env/:envId', async (req, res) => {
  try {
    await db.run('DELETE FROM env_vars WHERE id = ? AND site_id = ?', [req.params.envId, req.params.id]);
    res.json({ message: 'Environment variable deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET site custom domains
apiApp.get('/api/sites/:id/domains', async (req, res) => {
  try {
    const domains = await db.all('SELECT id, domain, created_at FROM custom_domains WHERE site_id = ?', [req.params.id]);
    res.json(domains);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ADD custom domain
apiApp.post('/api/sites/:id/domains', async (req, res) => {
  const siteId = req.params.id;
  const { domain } = req.body;
  
  if (!domain) return res.status(400).json({ error: 'Domain is required.' });
  
  try {
    // Check if domain is already used
    const existing = await db.get('SELECT id FROM custom_domains WHERE domain = ?', [domain]);
    if (existing) {
      return res.status(400).json({ error: `Domain "${domain}" is already mapped to another site.` });
    }
    
    const domainId = 'dom-' + crypto.randomBytes(8).toString('hex');
    await db.run('INSERT INTO custom_domains (id, site_id, domain) VALUES (?, ?, ?)', [domainId, siteId, domain]);
    res.status(201).json({ id: domainId, domain });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE custom domain
apiApp.delete('/api/sites/:id/domains/:domainId', async (req, res) => {
  try {
    await db.run('DELETE FROM custom_domains WHERE id = ? AND site_id = ?', [req.params.domainId, req.params.id]);
    res.json({ message: 'Domain mapping deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// CADDY Domain validation webhook
apiApp.get('/api/domains/check', async (req, res) => {
  const { domain } = req.query;
  if (!domain) return res.status(400).send('Domain query param is missing.');
  
  try {
    // Wildcard local subdomains are allowed
    if (domain.endsWith('.phoenix.local')) {
      return res.status(200).send('OK');
    }
    
    // Check custom domain registry
    const match = await db.get('SELECT id FROM custom_domains WHERE domain = ?', [domain]);
    if (match) {
      res.status(200).send('OK');
    } else {
      res.status(404).send('Not Found');
    }
  } catch (err) {
    res.status(500).send('Database error');
  }
});

// Catch-all to serve index.html for Dashboard Router (SPA support)
if (fs.existsSync(DASHBOARD_DIST_DIR)) {
  apiApp.get('*', (req, res) => {
    res.sendFile(path.join(DASHBOARD_DIST_DIR, 'index.html'));
  });
}

// Start API Server
apiApp.listen(PORT_API, () => {
  console.log(`Control Plane API listening on port ${PORT_API}`);
});

// ----------------------------------------------------
// 2. Dynamic Edge Proxy Server (Port 8080)
// ----------------------------------------------------
const proxyApp = express();
proxyApp.use(express.raw({ type: '*/*', limit: '10mb' })); // support arbitrary payloads for functions

// Dynamic routing middleware
proxyApp.use(async (req, res) => {
  // Extract host name, removing port if present
  let host = req.headers.host || '';
  host = host.split(':')[0];
  
  // Developer convenience features for local testing without DNS mappings
  const overrideHost = req.headers['x-phoenix-host'] || req.query.__host;
  if (overrideHost) {
    host = overrideHost;
  }
  
  if (!host) {
    return res.status(400).send('Bad Request: Missing Host header.');
  }
  
  let site = null;
  let deploy = null;
  let isPreview = false;
  let branchName = null;
  
  try {
    // 1. Check if branch preview subdomain: branch--sitename.phoenix.local
    if (host.includes('--') && host.endsWith('.phoenix.local')) {
      const parts = host.split('--');
      branchName = parts[0];
      const remainingHost = parts[1];
      const siteName = remainingHost.split('.')[0];
      
      site = await db.get('SELECT * FROM sites WHERE name = ?', [siteName]);
      if (site) {
        isPreview = true;
        // Fetch latest ready deploy for the preview branch
        deploy = await db.get(
          'SELECT * FROM deploys WHERE site_id = ? AND branch = ? AND status = "ready" ORDER BY created_at DESC LIMIT 1',
          [site.id, branchName]
        );
      }
    }
    // 2. Check if main subdomain: sitename.phoenix.local
    else if (host.endsWith('.phoenix.local')) {
      const siteName = host.split('.')[0];
      site = await db.get('SELECT * FROM sites WHERE name = ?', [siteName]);
      if (site) {
        deploy = await db.get(
          'SELECT * FROM deploys WHERE site_id = ? AND branch = ? AND status = "ready" ORDER BY created_at DESC LIMIT 1',
          [site.id, site.production_branch]
        );
      }
    }
    // 3. Check if registered custom domain
    else {
      const domainMapping = await db.get('SELECT site_id FROM custom_domains WHERE domain = ?', [host]);
      if (domainMapping) {
        site = await db.get('SELECT * FROM sites WHERE id = ?', [domainMapping.site_id]);
        if (site) {
          deploy = await db.get(
            'SELECT * FROM deploys WHERE site_id = ? AND branch = ? AND status = "ready" ORDER BY created_at DESC LIMIT 1',
            [site.id, site.production_branch]
          );
        }
      }
    }
    
    // Handle site not found
    if (!site) {
      return res.status(404).send(`Site not found for host: ${host}`);
    }
    
    // Handle no ready deploy
    if (!deploy) {
      return res.status(404).send(`
        <h1>Site is not ready</h1>
        <p>No active deployment exists for site <strong>${site.name}</strong> ${isPreview ? `on branch <strong>${branchName}</strong>` : ''}.</p>
        <p>Ensure you have triggered a successful build.</p>
      `);
    }
    
    const artifactId = deploy.artifact_id;
    const siteArtifactDir = path.join(ARTIFACTS_DIR, site.id, artifactId);
    
    if (!fs.existsSync(siteArtifactDir)) {
      return res.status(500).send(`Artifact directory matching deploy ${deploy.id} does not exist on disk.`);
    }

    // 4. Handle Serverless Functions Route
    // Matches: /_phoenix/fn/:fnName or /.netlify/functions/:fnName
    const fnRegex = /^\/(_phoenix\/fn|\.netlify\/functions)\/([^/]+)/;
    const fnMatch = req.path.match(fnRegex);
    if (fnMatch) {
      const fnName = fnMatch[2];
      const fnFilePath = path.join(siteArtifactDir, '_functions', `${fnName}.js`);
      
      if (!fs.existsSync(fnFilePath)) {
        return res.status(404).send(`Serverless function "${fnName}" not found.`);
      }
      
      // Parse query params and construct event payload
      const event = {
        path: req.path,
        httpMethod: req.method,
        headers: req.headers,
        queryStringParameters: req.query,
        body: req.body ? req.body.toString('utf8') : ''
      };
      
      console.log(`Routing request to function "${fnName}" in sandbox...`);
      const response = await runner.executeFunction(site.id, fnFilePath, event);
      
      // Apply response
      res.status(response.statusCode || 200);
      if (response.headers) {
        Object.keys(response.headers).forEach(key => {
          res.setHeader(key, response.headers[key]);
        });
      }
      res.send(response.body || '');
      return;
    }
    
    // 5. Serve Static Files
    let reqPath = decodeURIComponent(req.path);
    let targetFilePath = path.join(siteArtifactDir, reqPath);
    
    // If directory, look for index.html
    if (fs.existsSync(targetFilePath) && fs.statSync(targetFilePath).isDirectory()) {
      targetFilePath = path.join(targetFilePath, 'index.html');
    }
    
    // Support single page app router fallback (if path doesn't exist, serve root index.html)
    let serveFallbackSpa = false;
    let serve404 = false;
    
    if (!fs.existsSync(targetFilePath)) {
      // Check if root index.html exists (SPA behavior)
      const rootIndexHtml = path.join(siteArtifactDir, 'index.html');
      if (fs.existsSync(rootIndexHtml) && !req.path.includes('.')) {
        targetFilePath = rootIndexHtml;
        serveFallbackSpa = true;
      } else {
        // Look for custom 404.html page
        const custom404 = path.join(siteArtifactDir, '404.html');
        if (fs.existsSync(custom404)) {
          targetFilePath = custom404;
          serve404 = true;
        } else {
          return res.status(404).send('404 Not Found');
        }
      }
    }
    
    // Read and serve file
    const content = fs.readFileSync(targetFilePath);
    const contentType = mime.lookup(targetFilePath) || 'application/octet-stream';
    
    // Set headers
    res.setHeader('Content-Type', contentType);
    
    if (serve404) {
      res.status(404);
    } else {
      res.status(200);
    }
    
    // Caching Strategy
    // HTML is fetched fresh; assets are cached aggressively
    if (contentType.startsWith('text/html') || serveFallbackSpa || serve404) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    
    res.send(content);
    
  } catch (err) {
    console.error('Edge Proxy routing failed:', err);
    res.status(500).send(`Internal Edge Proxy Error: ${err.message}`);
  }
});

// Start Edge Proxy Server
proxyApp.listen(PORT_PROXY, () => {
  console.log(`Edge Proxy listening on port ${PORT_PROXY}`);
});
