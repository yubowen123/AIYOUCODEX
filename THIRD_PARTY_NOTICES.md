# Third-party notices

## Codex Taskboard

This package includes a pinned, prebuilt customized snapshot derived from
[chuspeeism/dashi-taskboard](https://github.com/chuspeeism/dashi-taskboard),
based on commit `677b544` and the verified local feature set from 2026-08-13.
The exact snapshot identity and included capabilities are recorded in
[`vendor/codex-taskboard/VERSION.json`](./vendor/codex-taskboard/VERSION.json).

Codex Taskboard is distributed under the Apache License 2.0. The bundled
license copy is available at
[`vendor/codex-taskboard/LICENSE`](./vendor/codex-taskboard/LICENSE).

The vendored web build also contains its own font notice at
[`vendor/codex-taskboard/dist/web/Inter-LICENSE.txt`](./vendor/codex-taskboard/dist/web/Inter-LICENSE.txt).

## Codex Workspace Enhancer asset layer

This package vendors the Asset Console service and embedded web surface from
[q2522879285-source/codex-workspace-enhancer](https://github.com/q2522879285-source/codex-workspace-enhancer),
based on commit `f41a6318fa7ddc9ebaf1e8941a842e7e0273466c`. The sidebar integration in this
repository adapts that Windows-oriented reference layer to the existing macOS
and Windows managed runtime without replacing the project-management feature.

Codex Workspace Enhancer is distributed under the MIT License. The bundled
license copy is available at
[`vendor/codex-workspace-enhancer/LICENSE`](./vendor/codex-workspace-enhancer/LICENSE).

## AIYOUMOVIE

The embedded editing engine and renderer in vendor/aiyoumovie include adapted code from AIYOUMOVIE. Copyright (c) 2026 Wonder Assembly LLC. See the [MIT license](vendor/aiyoumovie/LICENSE).

## 3D 预演台与创作画布

预演编辑器基于提供的 previz-stage 工程适配。Three.js、React、Scheduler、Mediabunny 和解码器的许可及源码入口见 [预演台第三方声明](vendor/previz-codex/THIRD_PARTY_NOTICES.md)。创作画布包含 AIYOUPLUS 共用组件和适配资源，参见[画布来源](vendor/aiyou-canvas/host/migration.json)与[组件许可](vendor/aiyou-canvas/aiyou/vendor/aiyouplus-canvas/notices/THIRD_PARTY_NOTICES.md)。第三方代码和资源沿用各自许可。
