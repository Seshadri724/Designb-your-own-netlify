const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const simpleGit = require('simple-git');
const db = require('./db');

const STORAGE_DIR = path.join(__dirname, '..', '..', 'storage');
const WORKSPACES_DIR = path.join(STORAGE_DIR, 'workspaces');
const ARTIFACTS_DIR = path.join(STORAGE_DIR, 'artifacts');
const LOGS_DIR = path.join(STORAGE_DIR, 'logs');

// Ensure directories exist
[WORKSPACES_DIR, ARTIFACTS_DIR, LOGS_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Simple in-memory build queue
const buildQueue = [];
let isBuilding = false;

/**
 * Pushes a new deploy job to the build queue.
 */
function enqueueBuild(deployId) {
  buildQueue.push(deployId);
  processQueue();
}

/**
 * Processes the next job in the build queue.
 */
async function processQueue() {
  if (isBuilding || buildQueue.length === 0) return;
  
  isBuilding = true;
  const deployId = buildQueue.shift();
  
  try {
    await runBuild(deployId);
  } catch (err) {
    console.error(`Build ${deployId} failed catastrophically:`, err);
  } finally {
    isBuilding = false;
    // Process next item in queue asynchronously
    setImmediate(processQueue);
  }
}

/**
 * Helper to recursively list all files in a directory for hashing.
 */
function getAllFiles(dirPath, arrayOfFiles = []) {
  if (!fs.existsSync(dirPath)) return arrayOfFiles;
  
  const files = fs.readdirSync(dirPath);
  
  files.forEach(file => {
    const filePath = path.join(dirPath, file);
    if (fs.statSync(filePath).isDirectory()) {
      arrayOfFiles = getAllFiles(filePath, arrayOfFiles);
    } else {
      arrayOfFiles.push(filePath);
    }
  });
  
  return arrayOfFiles;
}

/**
 * Computes a deterministic SHA-256 hash for a directory's contents.
 */
function hashDirectory(dirPath) {
  const files = getAllFiles(dirPath);
  if (files.length === 0) return 'empty-' + crypto.randomBytes(8).toString('hex');
  
  // Sort files to make the hash deterministic
  files.sort();
  
  const hash = crypto.createHash('sha256');
  
  files.forEach(filePath => {
    // Hash the relative path and file contents
    const relativePath = path.relative(dirPath, filePath).replace(/\\/g, '/');
    hash.update(relativePath);
    
    const content = fs.readFileSync(filePath);
    hash.update(content);
  });
  
  return hash.digest('hex');
}

/**
 * Helper to recursively copy directories.
 */
function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  
  for (let entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Helper to recursively delete directories.
 */
function rmDirSync(dirPath) {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

/**
 * Parses simple TOML files for build configurations.
 */
function parsePhoenixToml(workspacePath) {
  const tomlPath = path.join(workspacePath, 'phoenix.toml');
  const netlifyTomlPath = path.join(workspacePath, 'netlify.toml');
  
  let content = '';
  if (fs.existsSync(tomlPath)) {
    content = fs.readFileSync(tomlPath, 'utf8');
  } else if (fs.existsSync(netlifyTomlPath)) {
    content = fs.readFileSync(netlifyTomlPath, 'utf8');
  } else {
    return null;
  }
  
  const config = {};
  let currentSection = '';
  
  content.split('\n').forEach(line => {
    line = line.trim();
    if (!line || line.startsWith('#')) return;
    
    const sectionMatch = line.match(/^\[(.*)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      return;
    }
    
    const kvMatch = line.match(/^([^=]+)=(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1].trim();
      let val = kvMatch[2].trim();
      
      // Strip quotes
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.substring(1, val.length - 1);
      }
      
      if (currentSection) {
        if (!config[currentSection]) config[currentSection] = {};
        config[currentSection][key] = val;
      } else {
        config[key] = val;
      }
    }
  });
  
  return config;
}

/**
 * Runs the build pipeline for a deployment.
 */
async function runBuild(deployId) {
  const deploy = await db.get('SELECT * FROM deploys WHERE id = ?', [deployId]);
  if (!deploy) return;
  
  const site = await db.get('SELECT * FROM sites WHERE id = ?', [deploy.site_id]);
  if (!site) return;
  
  const workspacePath = path.join(WORKSPACES_DIR, site.id, deployId);
  const logFilePath = path.join(LOGS_DIR, `${deployId}.log`);
  const logStream = fs.createWriteStream(logFilePath, { flags: 'w' });
  
  const writeLog = (text) => {
    logStream.write(`[${new Date().toISOString()}] ${text}\n`);
    console.log(`[Build ${deployId}] ${text}`);
  };

  try {
    writeLog(`Starting build process for site "${site.name}" (deploy: ${deployId})...`);
    await db.run('UPDATE deploys SET status = "building" WHERE id = ?', [deployId]);
    
    // 1. Clone repository
    writeLog(`Cloning repository: ${site.repo_url} on branch: ${deploy.branch}...`);
    fs.mkdirSync(workspacePath, { recursive: true });
    
    // Check if repo_url is a local path
    const isLocalPath = fs.existsSync(site.repo_url);
    let isGitRepo = false;
    
    if (isLocalPath) {
      const gitDir = path.join(site.repo_url, '.git');
      isGitRepo = fs.existsSync(gitDir) && fs.statSync(gitDir).isDirectory();
    }

    if (isLocalPath && !isGitRepo) {
      writeLog(`Detected plain local folder (not a git repo). Copying files directly...`);
      copyDirSync(site.repo_url, workspacePath);
      await db.run(
        'UPDATE deploys SET commit_hash = ?, commit_message = ? WHERE id = ?',
        ['local-sync', 'Local direct file deployment', deployId]
      );
      writeLog(`Files copied successfully from ${site.repo_url}`);
    } else if (isLocalPath && isGitRepo) {
      writeLog(`Detected local Git repository. Cloning from local folder: ${site.repo_url}`);
      const git = simpleGit(workspacePath);
      await git.clone(site.repo_url, '.');
      writeLog(`Checking out branch: ${deploy.branch}...`);
      await git.checkout(deploy.branch);
      
      try {
        const log = await git.log({ maxCount: 1 });
        if (log && log.latest) {
          await db.run(
            'UPDATE deploys SET commit_hash = ?, commit_message = ? WHERE id = ?',
            [log.latest.hash, log.latest.message, deployId]
          );
          writeLog(`Commit: ${log.latest.hash.substring(0, 7)} - "${log.latest.message}"`);
        }
      } catch (e) {
        writeLog(`Could not retrieve commit logs: ${e.message}`);
      }
    } else {
      writeLog(`Cloning remote Git repository...`);
      const git = simpleGit(workspacePath);
      await git.clone(site.repo_url, '.');
      writeLog(`Checking out branch: ${deploy.branch}...`);
      await git.checkout(deploy.branch);
      
      try {
        const log = await git.log({ maxCount: 1 });
        if (log && log.latest) {
          await db.run(
            'UPDATE deploys SET commit_hash = ?, commit_message = ? WHERE id = ?',
            [log.latest.hash, log.latest.message, deployId]
          );
          writeLog(`Commit: ${log.latest.hash.substring(0, 7)} - "${log.latest.message}"`);
        }
      } catch (e) {
        writeLog(`Could not retrieve commit logs: ${e.message}`);
      }
    }

    // 2. Parse configuration
    let buildCommand = site.build_command;
    let publishDir = site.publish_dir;
    
    const fileConfig = parsePhoenixToml(workspacePath);
    if (fileConfig && fileConfig.build) {
      if (fileConfig.build.command) {
        buildCommand = fileConfig.build.command;
        writeLog(`Loaded build command from configuration file: "${buildCommand}"`);
      }
      if (fileConfig.build.publish) {
        publishDir = fileConfig.build.publish;
        writeLog(`Loaded publish directory from configuration file: "${publishDir}"`);
      }
    }
    
    // Clean publishDir path format
    publishDir = publishDir || 'dist';
    
    // 3. Prepare Environment Variables
    const envVars = await db.all('SELECT key, value FROM env_vars WHERE site_id = ?', [site.id]);
    const buildEnv = {};
    envVars.forEach(row => {
      buildEnv[row.key] = row.value;
    });
    
    // Write a local .env file in the workspace so local build processes pick it up naturally
    if (envVars.length > 0) {
      writeLog(`Injecting ${envVars.length} environment variables into build...`);
      let envContent = '';
      envVars.forEach(row => {
        envContent += `${row.key}=${row.value}\n`;
      });
      fs.writeFileSync(path.join(workspacePath, '.env'), envContent);
    }

    // 4. Run build command
    writeLog(`Running build command: "${buildCommand}"`);
    
    const hasDocker = await checkDockerAvailable();
    let buildSuccess = false;
    
    if (hasDocker) {
      writeLog('Using isolated Docker build container...');
      buildSuccess = await runBuildInDocker(workspacePath, buildCommand, buildEnv, logStream, writeLog);
    } else {
      writeLog('Docker is not running or unavailable. Falling back to local shell build...');
      buildSuccess = await runBuildLocally(workspacePath, buildCommand, buildEnv, logStream, writeLog);
    }
    
    if (!buildSuccess) {
      throw new Error(`Build command failed with non-zero exit code.`);
    }
    
    // 5. Verify publish directory
    let resolvedPublishPath = path.join(workspacePath, publishDir);
    writeLog(`Locating publish directory at: ${resolvedPublishPath}`);
    
    if (!fs.existsSync(resolvedPublishPath)) {
      writeLog(`Warning: Publish directory "${publishDir}" does not exist. Falling back to root directory.`);
      resolvedPublishPath = workspacePath;
    }
    
    // 6. Generate artifact ID (Hash directory)
    writeLog('Computing artifact hash...');
    const artifactId = hashDirectory(resolvedPublishPath);
    writeLog(`Generated artifact ID (SHA-256): ${artifactId}`);
    
    // 7. Store Artifact
    const targetArtifactPath = path.join(ARTIFACTS_DIR, site.id, artifactId);
    writeLog(`Storing artifact files in: ${targetArtifactPath}`);
    
    if (fs.existsSync(targetArtifactPath)) {
      writeLog('Artifact hash already exists in storage. Reusing existing build.');
    } else {
      copyDirSync(resolvedPublishPath, targetArtifactPath);
      writeLog('Artifact successfully saved.');
    }
    
    // 8. Bundle Serverless Functions
    // Look for functions in publishDir/functions or root/functions
    let functionsSrcPath = path.join(resolvedPublishPath, 'functions');
    if (!fs.existsSync(functionsSrcPath)) {
      functionsSrcPath = path.join(workspacePath, 'functions');
    }
    
    if (fs.existsSync(functionsSrcPath) && fs.statSync(functionsSrcPath).isDirectory()) {
      writeLog('Found serverless functions. Copying handlers to artifact store...');
      const targetFunctionsPath = path.join(targetArtifactPath, '_functions');
      copyDirSync(functionsSrcPath, targetFunctionsPath);
      writeLog('Serverless functions bundled successfully.');
    }
    
    // 9. Update Database Status
    await db.run(
      'UPDATE deploys SET status = "ready", artifact_id = ? WHERE id = ?',
      [artifactId, deployId]
    );
    writeLog('Deploy status marked as READY.');
    
    // 10. Atomic pointer update (production or preview subdomains)
    // Dynamic routing resolves domains using SQLite, so updating mappings is instant and zero-downtime.
    writeLog('Deployment completed successfully!');
    
  } catch (err) {
    writeLog(`Build failed: ${err.message}`);
    await db.run('UPDATE deploys SET status = "failed" WHERE id = ?', [deployId]);
  } finally {
    // Close log stream
    logStream.end();
    
    // 11. Clean up workspace
    try {
      writeLog(`Cleaning up temporary workspace files...`);
      rmDirSync(workspacePath);
    } catch (e) {
      console.error(`Could not clean up workspace ${workspacePath}: ${e.message}`);
    }
  }
}

/**
 * Checks if Docker is available.
 */
function checkDockerAvailable() {
  return new Promise((resolve) => {
    // Switch context to default which we verified works
    exec('docker context use default; docker ps', (err) => {
      if (err) resolve(false);
      else resolve(true);
    });
  });
}

/**
 * Runs build inside an isolated Docker container.
 */
function runBuildInDocker(workspacePath, buildCommand, envVars, logStream, writeLog) {
  return new Promise((resolve) => {
    // Standardize Windows path format for Docker volume mount
    let formattedPath = path.resolve(workspacePath);
    
    // In Windows, convert "C:\path" to "/c/path" or similar for Docker mounting
    if (process.platform === 'win32') {
      formattedPath = formattedPath.replace(/\\/g, '/');
      const driveMatch = formattedPath.match(/^([a-zA-Z]):/);
      if (driveMatch) {
        const driveLetter = driveMatch[1].toLowerCase();
        formattedPath = formattedPath.replace(/^[a-zA-Z]:/, `/${driveLetter}`);
      }
    }
    
    // Construct environment variables flags
    const envFlags = [];
    Object.keys(envVars).forEach(key => {
      // Escape value quotes for shell safety
      const escapedVal = String(envVars[key]).replace(/"/g, '\\"');
      envFlags.push(`-e "${key}=${escapedVal}"`);
    });
    
    const envStr = envFlags.join(' ');
    
    // Build docker run command
    // Using node:20-alpine image which contains Node/NPM.
    // Mounting the workspace inside the container.
    const dockerCmd = `docker run --rm -v "${formattedPath}:/workspace" -w /workspace ${envStr} node:20-alpine sh -c "${buildCommand.replace(/"/g, '\\"')}"`;
    
    writeLog(`Executing in Docker: ${dockerCmd}`);
    
    const child = exec(dockerCmd);
    
    child.stdout.on('data', data => {
      logStream.write(data);
      console.log(`[Docker Stdout] ${data.trim()}`);
    });
    
    child.stderr.on('data', data => {
      logStream.write(data);
      console.warn(`[Docker Stderr] ${data.trim()}`);
    });
    
    child.on('close', code => {
      writeLog(`Docker build container exited with code: ${code}`);
      resolve(code === 0);
    });
  });
}

/**
 * Fallback to run build locally on the host.
 */
function runBuildLocally(workspacePath, buildCommand, envVars, logStream, writeLog) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const shell = isWin ? 'powershell.exe' : 'sh';
    const args = isWin ? ['-NoProfile', '-Command', buildCommand] : ['-c', buildCommand];
    
    const child = spawn(shell, args, {
      cwd: workspacePath,
      env: {
        ...process.env,
        ...envVars
      },
      shell: isWin ? false : true
    });
    
    child.stdout.on('data', data => {
      logStream.write(data);
      console.log(`[Local Stdout] ${data.toString().trim()}`);
    });
    
    child.stderr.on('data', data => {
      logStream.write(data);
      console.warn(`[Local Stderr] ${data.toString().trim()}`);
    });
    
    child.on('close', code => {
      writeLog(`Local build process exited with code: ${code}`);
      resolve(code === 0);
    });
  });
}

module.exports = {
  enqueueBuild,
  runBuild
};
