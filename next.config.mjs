/** @type {import('next').NextConfig} */
const nextConfig = { outputFileTracingIncludes: { "/api/seed": ["./seed/*.bin"] } };

export default nextConfig;
