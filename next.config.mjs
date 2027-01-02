/** @type {import("next").NextConfig} */
const nextConfig = {
  async headers() {
    return [{ source: "/sounds/:f*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }] }];
  },
};

export default nextConfig;
