# @bdd-source: src/engine/progress.ps1
# @bdd-anchor: Get-WpmProgressShape
# @bdd-anchor: Get-WpmProgressLines
# @bdd-anchor: New-Text
# @bdd-anchor: Get-WpmProgressPresetNames
# @bdd-anchor: Get-WpmProgressRect
# @bdd-anchor: Get-WpmProgressLingerRemaining
# @bdd-hash: 634a6e798dc1

Feature: engine/progress
  作为本仓维护者
  我需要 src/engine/progress.ps1 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】engine/progress 的导出面与锚点一致
    Given 源码文件 "src/engine/progress.ps1" 存在于当前工作树
    And 其导出面包含 `Get-WpmProgressShape`、`Get-WpmProgressLines`、`New-Text`、`Get-WpmProgressPresetNames`、`Get-WpmProgressRect`、`Get-WpmProgressLingerRemaining`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/engine/progress.feature 的锚点与源码导出一一对应

  Scenario: 【现状】engine/progress 的镜像与源码同 commit 维护
    Given 源码文件 "src/engine/progress.ps1" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
