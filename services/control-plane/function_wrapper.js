// Sandboxed Function Wrapper
// Executes a Netlify-style serverless function handler in an isolated process.

const path = require('path');

// Read function path from arguments
const functionPath = process.argv[2];
if (!functionPath) {
  console.error(JSON.stringify({
    statusCode: 500,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'Function path not specified' })
  }));
  process.exit(1);
}

// Read event object from stdin
let inputData = '';
process.stdin.on('data', chunk => {
  inputData += chunk;
});

process.stdin.on('end', async () => {
  try {
    const event = JSON.parse(inputData || '{}');
    
    // Resolve absolute path to the target function
    const resolvedPath = path.resolve(functionPath);
    
    // Clear require cache for this function to ensure fresh execution
    delete require.cache[resolvedPath];
    
    // Require the user function module
    const userModule = require(resolvedPath);
    
    // Expect standard Netlify exports.handler
    if (typeof userModule.handler !== 'function') {
      throw new Error('Exported module does not contain a "handler" function.');
    }
    
    const context = {
      clientContext: {},
      functionName: path.basename(functionPath, '.js'),
      functionVersion: '$LATEST',
      memoryLimitInMB: '128',
      awsRequestId: 'req-' + Math.random().toString(36).substring(2, 11)
    };
    
    // Execute handler
    const response = await userModule.handler(event, context);
    
    // Output JSON response to stdout
    console.log(JSON.stringify(response || {}));
    process.exit(0);
  } catch (err) {
    // Print failure response structure
    console.log(JSON.stringify({
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: 'Runtime Error',
        message: err.message,
        stack: err.stack
      })
    }));
    process.exit(0); // Exit cleanly so we parse the error payload from stdout
  }
});
