# @bdd-source: src/engine/handoff.ps1
# @bdd-anchor: Get-WpmHandoffPath
# @bdd-anchor: Get-WpmNowMs
# @bdd-anchor: Read-WpmHandoffLease
# @bdd-anchor: Write-WpmHandoffLease
# @bdd-anchor: Get-WpmHandoffTtlClamp
# @bdd-anchor: Get-WpmHandoffSummary
# @bdd-hash: 0fbeb79f3a3a

Feature: engine/handoff
  作为本仓维护者
  我需要 src/engine/handoff.ps1 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】engine/handoff 的导出面与锚点一致
    Given 源码文件 "src/engine/handoff.ps1" 存在于当前工作树
    And 其导出面包含 `Get-WpmHandoffPath`、`Get-WpmNowMs`、`Read-WpmHandoffLease`、`Write-WpmHandoffLease`、`Get-WpmHandoffTtlClamp`、`Get-WpmHandoffSummary`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/engine/handoff.feature 的锚点与源码导出一一对应

  Scenario: 【现状】engine/handoff 的镜像与源码同 commit 维护
    Given 源码文件 "src/engine/handoff.ps1" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
