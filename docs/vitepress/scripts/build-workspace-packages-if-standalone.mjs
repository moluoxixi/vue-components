import { execFileSync } from 'node:child_process'
import process from 'node:process'

// Turbo 已通过 docs#typecheck / docs#test 的 ^build 完成依赖构建。
// 仅独立运行时补建，否则 Vite 会清空其他并行任务正在读取的 dist。
if (!process.env.TURBO_HASH) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build:workspace-packages'], {
    stdio: 'inherit',
  })
}
