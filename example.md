# 高级甘特图 Pro · 功能演示 / Advanced Gantt Pro Demo

这个笔记演示插件的全部功能。**图表可直接操作**：拖动任务条改期、拖左右边缘改工期、拖圆点改进度、从任务端点小圆点拖到另一任务建依赖、双击打开编辑框、右键出菜单；改动实时写回下面这段代码，Ctrl+Z 可撤销。命令面板搜索「高级甘特图」进入独立视图，可按负责人/状态筛选、切换资源负载图、导出 CSV/源码。

## 1. 完整项目计划（关键路径 · 负责人 · 基线 · 汇总）

```gantt
title 产品发布计划
dateFormat YYYY-MM-DD
excludes weekends
holidays 2026-12-25, 2026-12-26
weekStart monday

section 设计
需求评审      :done, a1, 2026-12-10, 3d, @张三
原型设计      :active, 60%, a2, after a1, 5d, @李四
方案定稿      :milestone, m1, after a2, 0d, @张三

section 开发
后端 API      :crit, b1, after a2+2d, 7d, @王五, due:2026-12-24, effort:40h
前端页面      :b2, after a2, 6d, @赵六, effort:32h
联调测试      :b3, after b1 b2, 4d, @李四
灰度发布      :milestone, m2, after b3, 0d

section 收尾
使用文档      :skip, c1, since a2, 5d, @张三
正式上线      :milestone, m3, after b3, 0d

baseline b1, 2026-12-20, 9d
```

看点：**红色**任务是 CPM 算出的关键路径（零浮动）；`@姓名` 显示在任务名右侧；后端 API 的虚线框是计划基线、旗帜是 `due:` 截止日期、悬浮提示含 `effort:` 工时；每个分组有一行 `∑ 汇总` 条（点击分组标题可折叠）；表头有任务/完成率/逾期统计；蓝色虚线是今日进度线；底部有图例。

## 2. 逾期与里程碑倒计时

```gantt
title 逾期示例
x 历史遗留问题 :active, 30%, x1, 2026-11-01, 5d, @王五
y 里程碑倒计时 :milestone, y1, 2026-12-25, 0d
```

看点：过期未完成的任务带 ⚠ 并标红；里程碑的悬浮提示显示「还有几天 / 已过几天」。

## 3. 关闭关键路径高亮（对比用）

```gantt
title 纯计划视图
critPath off
todayMarker off
a :a1, 2026-12-15, 4d
b :a2, after a1, 3d
c :a3, after a2, 2d
```

> 快捷键：点任务条后 → `←/→` 改期，`Shift+←/→` 改工期，`PgUp/PgDn` 改进度，`Enter` 编辑，`Ctrl+Z` 撤销。独立视图工具栏可切换「资源负载」看每位负责人每天的并行任务与超载天数。右栏空白处右键勾选「甘特任务」面板。
