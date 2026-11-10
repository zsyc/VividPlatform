# Kelp 版图生成器

`src/kelp/` 集中存放 Kelp 源码和本地资料。Python 生成器和本说明可由 Git 跟踪；`local/` 整体被 `.gitignore` 忽略，不得强制加入 Git。忽略并不等于备份，迁移机器或克隆仓库时须另行复制 `local/`。

```text
src/kelp/
├── render_manual_layout.py    v15 生成器源码
└── local/                     本地资料，不跟踪、不发布
    ├── baseline/v15/          用户确认的地图 ZIP、背景、双视角图及原脚本
    ├── inputs/                本地渲染字体
    ├── experiments/           交互原型和三层联通实验压缩包
    └── output/                重新生成的图片，不覆盖 baseline
```

## 生成预览

依赖 Python 3 和 Pillow。以下路径相对于仓库根目录：

```bash
python3 src/kelp/render_manual_layout.py \
  --map-zip src/kelp/local/baseline/v15/藻影追猎地图.zip \
  --background src/kelp/local/baseline/v15/背景.jpg \
  --font src/kelp/local/inputs/NotoSansSC.otf \
  --output-dir src/kelp/local/output/v15
```

生成鲨鱼、章鱼两张 JPG。仓库内部的输出仅允许放入 `src/kelp/local/output/`；也可以输出到仓库外。基线图和原始输入只作参考，不应被新实验覆盖。
