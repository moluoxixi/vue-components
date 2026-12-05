# @moluoxixi/open-in-editor

Node.js 本地源码定位工具。复用 [launch-editor](https://github.com/vitejs/launch-editor) 的编辑器参数映射，通过文件绝对路径和从 1 开始的行列打开源码。

```ts
import { openSourceInEditor } from '@moluoxixi/open-in-editor'

const editor = await openSourceInEditor({ file: '/workspace/src/Table.vue', line: 36, column: 4 })
```

默认顺序为 VS Code、WebStorm、用户默认编辑器。传入 `order` 可以调整顺序，也可以加入 `idea` 使用 IntelliJ IDEA。已尝试的启动器不存在或立即报错时会尝试下一项。用户默认项依次读取 `LAUNCH_EDITOR`、`VISUAL`、`EDITOR` 中的图形编辑器启动命令，再使用系统文件关联。系统文件关联打开文件，行列定位由编辑器启动器提供。

在浏览器中可通过 `@moluoxixi/open-in-editor/preferences` 读取策略常量和类型。发起跳转的服务须先校验文件访问权限和源码位置。
