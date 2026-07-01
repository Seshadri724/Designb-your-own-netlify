const fs = require('fs');
const path = require('path');

console.log('Phoenix Cross-Platform Build Process starting...');

try {
  // Ensure dist folder exists
  if (!fs.existsSync('dist')) {
    fs.mkdirSync('dist', { recursive: true });
    console.log('Created dist/ directory.');
  }
  
  // Copy index.html
  fs.copyFileSync('index.html', path.join('dist', 'index.html'));
  console.log('Copied index.html to dist/index.html');
  
  console.log('Build completed successfully!');
  process.exit(0);
} catch (err) {
  console.error('Build process failed:', err.message);
  process.exit(1);
}
