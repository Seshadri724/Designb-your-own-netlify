# 🔥 Project Phoenix: A Personal Atomic Deployment Platform

**Phoenix** is a self-hosted, single-user platform that automates the build, deploy, and hosting of static websites and serverless functions directly from local folders or remote Git repositories. It replicates the core experience of services like Netlify or Vercel—atomic zero-downtime deploys, instant rollbacks, per-branch preview environments, custom domains, and serverless functions—but runs entirely on infrastructure you control.

---

## 🚀 Key Features

*   **⚡ Atomic Deploys:** Traffic pointer swaps occur instantly inside the SQLite database, ensuring zero downtime and preventing mixed-state asset delivery.
*   **↩️ Instant Rollbacks:** Roll back production traffic to any past ready deployment in under a second with a single click.
*   **🐳 Ephemeral Docker Builds:** Builds run inside isolated, ephemeral Docker containers (falling back to host execution if Docker is offline).
*   **🛠️ Platform-Independent Builds:** Built-in support for cross-platform JavaScript build scripts (like `node build.js`).
*   **🌐 Branch Preview Subdomains:** Automatically generates subdomains for branch deployments (`[branch]--[sitename].phoenix.local`) alongside standard production domains.
*   **☁️ Sandboxed Serverless Functions:** Run JavaScript serverless functions inside isolated Node.js child processes with automatic request-event mapping, custom environment variables, and execution timeouts.
*   **🔒 Secrets Encrypted at Rest:** Custom environment variables are stored in SQLite encrypted using AES-256-GCM.
*   **🚦 Caddy Edge Proxy Integration:** Integrated Caddy configurations with dynamic on-demand TLS checks for automated SSL/TLS provisioning.

---

## 🏗️ Architecture

```
                       +-----------------+      +------------------+
                       |   GitHub / Git  |      | User Browser     |
                       +--------+--------+      +--------+---------+
                                | webhook, clone             | HTTPS (80/443)
                                v                            v
                +-------------------------------+  +-----------------------+
                |     Phoenix Control Plane     |  |  Caddy Edge Proxy     |
                |  (Web Server, API, Dashboard) |  | (Auto SSL, Router)    |
                +------+--------------+---------+  +----------+------------+
                       |              |                        |
                       v              v                        |
                +-------------+ +----------------+            |
                | Build Runner| |  Artifact Store|            |
                | (Docker/Host)| | (Local Storage)            |
                +------+------+ +-------+--------+            |
                       |                |  artifact lookup    |
                       |                v                     |
                       |      +--------+--------+            |
                       |      |   SQLite Database|<-----------+
                       |      | (domain ->      |
                       |      |  artifact ID)    |
                       |      +--------+---------+
                       |
                       v
               +-------------------+
               | Function Runtime  |
               | (Isolated Node)   |
               +-------------------+
```

---

## 📂 Project Structure

```
c:/SESHU/OTHER PROJECTS/MY NETLIFY/
├── Caddyfile                   # Caddy reverse proxy and TLS configuration
├── docker-compose.yml          # Container configuration for production-like runs
├── README.md                   # Platform documentation
├── dashboard/                  # React + Vite static dashboard application
│   ├── index.html
│   ├── package.json
│   ├── src/
│   │   ├── main.jsx
│   │   ├── App.jsx
│   │   └── index.css           # Glassmorphic premium styling system
├── services/
│   └── control-plane/          # Combined backend API and dynamic Edge Proxy
│       ├── Dockerfile
│       ├── package.json
│       ├── server.js           # Server start, REST API, and edge proxy middleware
│       ├── db.js               # Promise-based SQLite helper interface
│       ├── builder.js          # Git cloner & Docker / local build manager
│       ├── runner.js           # Serverless execution monitor and sandbox spawner
│       └── function_wrapper.js # Execution harness for serverless modules
└── sample-site/                # A test application to deploy
    ├── index.html              # Frontend page fetching a function
    ├── build.js                # Cross-platform build script
    ├── phoenix.toml            # Build settings file
    └── functions/
        └── hello.js            # Node.js Netlify-signature serverless handler
```

---

## 🛠️ Quick Start (Local Development)

### 1. Build the Dashboard
Install dashboard dependencies and compile the frontend static files so they can be served by the control plane API:
```bash
cd dashboard
npm install
npm run build
```

### 2. Run the Control Plane & Edge Proxy
Install backend dependencies and start the servers:
```bash
cd ../services/control-plane
npm install
npm start
```
*   **Dashboard & API** will listen on: `http://localhost:3000`
*   **Dynamic Edge Proxy** will listen on: `http://localhost:8080`

### 3. Deploy the Sample Site
1.  Open the dashboard: `http://localhost:3000` in your web browser.
2.  Click **New Site** (or **Create Your First Site**).
3.  Enter the following details:
    *   **Site Name:** `demo-site`
    *   **Git Path / Repository URL:** Enter the absolute path to your sample-site folder: `c:\SESHU\OTHER PROJECTS\MY NETLIFY\sample-site`
    *   **Branch:** `main`
    *   **Build Command:** `node build.js`
    *   **Publish Directory:** `dist`
4.  Click **Deploy Site**.
5.  Click on the `demo-site` card in the dashboard.
6.  Under the **Deploys** tab, click **Logs** next to the pending deployment to watch the build output in real-time.
7.  Once the status changes to `ready`, visit the proxy bypass URL: `http://localhost:8080/?__host=demo-site.phoenix.local`
8.  Test the serverless function by clicking **Fetch Serverless Function**.

---

## 🐳 Running with Docker Compose & Caddy

For staging/production environments, Project Phoenix runs in Docker Compose behind Caddy:

1.  Start the containers:
    ```bash
    docker compose up --build -d
    ```
2.  Map subdomains in your hosts file (`C:\Windows\System32\drivers\etc\hosts`) to point to `127.0.0.1`:
    ```hosts
    127.0.0.1 phoenix.local
    127.0.0.1 demo-site.phoenix.local
    127.0.0.1 main--demo-site.phoenix.local
    ```
3.  Access the admin dashboard at: `http://phoenix.local`
4.  Access the site directly via: `http://demo-site.phoenix.local`

---

## ⚙️ Serverless Function Signatures

Serverless functions reside in the `functions/` directory of your repository. They export a standard asynchronous handler:

```javascript
// functions/hello.js
exports.handler = async function(event, context) {
  const name = event.queryStringParameters.name || "World";
  
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: `Hello ${name} from serverless!`
    })
  };
};
```

*   **`event`** payload contains: `path`, `httpMethod`, `headers`, `queryStringParameters`, and `body` string.
*   **`context`** contains: `functionName` and `awsRequestId`.
