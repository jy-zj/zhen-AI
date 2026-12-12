# push.ps1 — 一键把 YGGPT bundle 推到 GitHub（JYZJ/dsh-yg-gpt）
# 双击运行即可：Git Credential Manager 会弹窗让你登录一次，之后自动完成建仓与推送。

$ErrorActionPreference = 'Stop'
$repoDir = 'D:\难绷\g\dsh-custom-llm-bundle'
$git = 'C:\Program Files\Git\bin\git.exe'
$owner = 'JYZJ'
$repo = 'dsh-yg-gpt'

Set-Location $repoDir

Write-Host "[1/5] 网络自检..." -ForegroundColor Cyan
$ok = $false
for ($i = 1; $i -le 10; $i++) {
    try {
        $r = Invoke-WebRequest 'https://api.github.com/zen' -UseBasicParsing -TimeoutSec 8
        if ($r.StatusCode -eq 200) { $ok = $true; break }
    } catch { }
    Start-Sleep -Seconds 2
}
if (-not $ok) { Write-Host "api.github.com 不通，稍后重试" -ForegroundColor Yellow }

Write-Host "[2/5] 配置 git 网络参数（schannel + 不吊销检查）..." -ForegroundColor Cyan
& $git config http.sslBackend schannel
& $git config http.schannelCheckRevoke false
& $git config http.lowSpeedLimit 0
& $git config http.lowSpeedTime 999999
& $git config http.version HTTP/1.1
& $git config credential.helper manager

Write-Host "[3/5] 尝试通过 API 建仓（需要凭据）..." -ForegroundColor Cyan
$body = @{ name = $repo; private = $false; description = 'YGGPT 大模型 — DSH 自定义 LLM Bundle（团队协作/三档推理/图片生成）' } | ConvertTo-Json
$created = $false
try {
    $token = $env:GH_TOKEN
    if (-not $token) {
        # 让 GCM 提供凭据：对 api.github.com 做一次需要认证的请求
        $credLine = "protocol=https`nhost=api.github.com`n`n" | & $git credential fill 2>$null
        $token = ($credLine | Select-String '^password=').ToString().Replace('password=', '')
    }
    if ($token) {
        $h = @{ Authorization = "token $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'dsh-push-script' }
        try {
            Invoke-RestMethod "https://api.github.com/repos/$owner/$repo" -Headers $h -TimeoutSec 10 | Out-Null
            Write-Host "仓库已存在，跳过创建" -ForegroundColor Green
            $created = $true
        } catch {
            Invoke-RestMethod "https://api.github.com/user/repos" -Method Post -Headers $h -Body $body -TimeoutSec 20 | Out-Null
            Write-Host "仓库创建成功" -ForegroundColor Green
            $created = $true
        }
    }
} catch {
    Write-Host "API 建仓失败：$($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host "[4/5] 推送..." -ForegroundColor Cyan
& $git remote remove origin 2>$null
& $git remote add origin "https://github.com/$owner/$repo.git"
if (-not $created) {
    Write-Host "如果仓库还不存在，请先在浏览器打开 https://github.com/new?name=$repo 点创建（一次即可）" -ForegroundColor Yellow
    Start-Process "https://github.com/new?name=$repo"
    Read-Host "创建完成后按回车继续"
}
& $git push -u origin main

Write-Host "[5/5] 完成 ✓  https://github.com/$owner/$repo" -ForegroundColor Green
Read-Host "按回车关闭"
