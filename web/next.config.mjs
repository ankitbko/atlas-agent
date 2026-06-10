/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Atlas server (invocations host) terminates the AG-UI WebSocket at /invocations_ws.
  // Set NEXT_PUBLIC_ATLAS_WS to its ws(s):// URL; defaults to the local host on :8088.
};

export default nextConfig;
