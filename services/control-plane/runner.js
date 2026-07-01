const { spawn } = require('child_process');
const path = require('path');
const db = require('./db');

const WRAPPER_PATH = path.join(__dirname, 'function_wrapper.js');

/**
 * Executes a serverless function in an isolated Node.js child process.
 * 
 * @param {string} siteId - ID of the site
 * @param {string} functionPath - Absolute path to the JS function file
 * @param {object} event - Netlify-compatible event object
 * @param {number} timeoutMs - Timeout in milliseconds (default 10s)
 * @returns {Promise<object>} Response object containing statusCode, body, and headers
 */
async function executeFunction(siteId, functionPath, event, timeoutMs = 10000) {
  // Load environment variables for the site
  const envVars = await db.all('SELECT key, value FROM env_vars WHERE site_id = ?', [siteId]);
  const customEnv = {};
  envVars.forEach(row => {
    customEnv[row.key] = row.value;
  });

  return new Promise((resolve, reject) => {
    // Spawn child process running the function wrapper
    const child = spawn(process.execPath, [WRAPPER_PATH, functionPath], {
      env: {
        ...process.env,
        ...customEnv
      },
      stdio: ['pipe', 'pipe', 'pipe'] // stdin, stdout, stderr
    });

    let stdoutData = '';
    let stderrData = '';
    let resolved = false;

    // Set timeout to terminate execution
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        child.kill('SIGKILL');
        resolve({
          statusCode: 502,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Gateway Timeout', message: 'Function execution timed out' })
        });
      }
    }, timeoutMs);

    child.stdout.on('data', chunk => {
      stdoutData += chunk;
    });

    child.stderr.on('data', chunk => {
      stderrData += chunk;
    });

    child.on('error', err => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({
          statusCode: 500,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Process Error', message: err.message })
        });
      }
    });

    child.on('close', code => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);

      if (code !== 0 && !stdoutData) {
        resolve({
          statusCode: 500,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            error: 'Execution Failed',
            message: `Function process exited with code ${code}`,
            stderr: stderrData
          })
        });
        return;
      }

      try {
        const response = JSON.parse(stdoutData.trim());
        resolve(response);
      } catch (err) {
        resolve({
          statusCode: 500,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            error: 'Response Parsing Error',
            message: 'Failed to parse function output as JSON',
            rawOutput: stdoutData,
            stderr: stderrData
          })
        });
      }
    });

    // Write event object to stdin and close stdin stream
    child.stdin.write(JSON.stringify(event));
    child.stdin.end();
  });
}

module.exports = {
  executeFunction
};
