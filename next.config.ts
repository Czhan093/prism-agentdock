import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // standalone 供桌面版随包运行；浏览器开发模式不受影响
  output: "standalone",
  devIndicators: false,
};

export default nextConfig;
