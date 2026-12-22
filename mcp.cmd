@echo off
cd /d "%~dp0"
pnpm exec tsx mcp/server.ts
