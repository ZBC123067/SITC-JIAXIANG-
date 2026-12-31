[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Bundle,
    [Parameter(Mandatory=$true)][string]$Site,
    [Parameter(Mandatory=$true)][string]$Data,
    [Parameter(Mandatory=$true)][string]$OperatorSid
)
$ErrorActionPreference='Stop'
$name='SITCJiaxiang'
$binaryRoot=Join-Path $env:ProgramFiles 'SITC-JIAXIANG'
$stateRoot=Join-Path $env:ProgramData 'SITC-JIAXIANG'
$image=Join-Path $binaryRoot 'SiteService.exe'
$controller=Join-Path $env:SystemRoot 'System32\sc.exe'
$log=Join-Path (Split-Path -Parent $Bundle) 'service-install.log'
$created=$false

function Report-ServiceSetup([string]$text) {
    [IO.File]::AppendAllText($log, ([DateTime]::Now.ToString('s')+' '+$text+[Environment]::NewLine))
}
function Invoke-ServiceControl([string[]]$Arguments) {
    $output=& $controller @Arguments
    if ($LASTEXITCODE -ne 0) { throw ("Service control failed: " + ($output -join ' ')) }
    return $output
}
function Grant-SiteAccess([string]$Path,[string]$Identity,[string]$Rights) {
    $aclTool=Join-Path $env:SystemRoot 'System32\icacls.exe'
    $result=& $aclTool $Path /grant ("*"+$Identity+":"+$Rights)
    if ($LASTEXITCODE -ne 0) { throw ("ACL error on "+$Path+" "+($result -join ' ')) }
}
function Confirm-RealDirectory([string]$Path) {
    $item=Get-Item -LiteralPath $Path -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw ("Expected a real directory: "+$Path)
    }
}
function Grant-SiteTraversal([string]$Path,[Security.Principal.SecurityIdentifier]$Identity) {
    # Node resolves the site path one directory at a time. Grant traversal
    # and attributes on this directory only. Do not grant listing or inheritance.
    Confirm-RealDirectory $Path
    $acl=Get-Acl -LiteralPath $Path
    $access=[Security.AccessControl.FileSystemRights]::ReadAttributes -bor [Security.AccessControl.FileSystemRights]::Traverse
    $rule=New-Object Security.AccessControl.FileSystemAccessRule($Identity,$access,'None','None','Allow')
    $acl.AddAccessRule($rule)
    if (-not [SiteParentSecurity]::SetFileSecurity($Path,4,$acl.GetSecurityDescriptorBinaryForm())) {
        throw "Could not set directory traversal on $Path"
    }
}
try {
    $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
    $principal=New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Windows administrator approval is required' }
    if ($identity.User.Value -ne $OperatorSid) { throw 'Expected the installing Windows account' }
    foreach($dir in @($Bundle,$Site,$Data,(Join-Path $Data 'ilog-db'))) { Confirm-RealDirectory $dir }
    $Bundle = (Resolve-Path -LiteralPath $Bundle).Path
    $Site = (Resolve-Path -LiteralPath $Site).Path
    $Data = (Resolve-Path -LiteralPath $Data).Path
    if (-not (Test-Path -LiteralPath "$Data\storage.key") -or -not (Test-Path -LiteralPath "$Site\.env")) { throw 'Expected site configuration and database' }
    if (Get-Service -Name $name -ErrorAction SilentlyContinue) { throw 'This service is already registered' }
    if ((Test-Path -LiteralPath $binaryRoot) -or (Test-Path -LiteralPath $stateRoot)) { throw 'Existing service files found. Check them before installing.' }
    $files=@('SiteService.exe','node.exe','deploy\windows\site-host.mjs','server\https-access.mjs','server\lib\security-middleware.mjs')
    $manifest=Get-Content -LiteralPath "$Bundle\hashes.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach($file in $files){
        if ((Get-FileHash -LiteralPath (Join-Path $Bundle $file)).Hash -ne $manifest.$file) { throw "Bundle mismatch: $file" }
    }
    Report-ServiceSetup 'Installing the dedicated Windows service'
    New-Item -Path $binaryRoot,$stateRoot -ItemType Directory | Out-Null
    Confirm-RealDirectory $binaryRoot
    Confirm-RealDirectory $stateRoot
    $protected=New-Object System.Security.AccessControl.DirectorySecurity
    $protected.SetAccessRuleProtection($true,$false)
    foreach($id in @('S-1-5-18','S-1-5-32-544',$OperatorSid)) {
        $sidObject=New-Object System.Security.Principal.SecurityIdentifier($id)
        $rights=if ($id -eq $OperatorSid) { 'ReadAndExecute' } else { 'FullControl' }
        $rule=New-Object Security.AccessControl.FileSystemAccessRule($sidObject,$rights,'ContainerInherit,ObjectInherit','None','Allow')
        $protected.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $stateRoot -AclObject $protected
    New-Item -Path "$binaryRoot\deploy\windows","$binaryRoot\server\lib","$stateRoot\run" -ItemType Directory -Force | Out-Null
    foreach($file in $files) {
        $target=Join-Path $binaryRoot $file
        Copy-Item -LiteralPath (Join-Path $Bundle $file) -Destination $target
        if ((Get-FileHash -LiteralPath $target).Hash -ne $manifest.$file) { throw "Install mismatch: $file" }
    }
    [IO.File]::WriteAllText("$binaryRoot\site.path",$Site)
    New-Service -Name $name -DisplayName 'SITC JIAXIANG Web' -StartupType Disabled -BinaryPathName ('"'+$image+'"') -Description 'SITC JIAXIANG loopback website and restricted HTTPS gateway' | Out-Null
    $created=$true
    Invoke-ServiceControl @('config',$name,'obj=',"NT SERVICE\$name") | Out-Null
    Invoke-ServiceControl @('sidtype',$name,'unrestricted') | Out-Null
    $svcAccount=New-Object System.Security.Principal.NTAccount("NT SERVICE\$name")
    $sid=$svcAccount.Translate([System.Security.Principal.SecurityIdentifier]).Value
    $service=Get-CimInstance -ClassName Win32_Service -Filter "Name='$name'"
    if ($service.StartName -ne "NT SERVICE\$name" -or $service.PathName.Trim('"') -ne $image) { throw 'Service identity check failed' }
    Report-ServiceSetup 'Virtual service account verified'
    if ($Site.StartsWith($env:USERPROFILE + '\', [StringComparison]::OrdinalIgnoreCase)) {
        Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class SiteParentSecurity {
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool SetFileSecurity(string path, uint information, byte[] descriptor);
}
'@
        $serviceSid=New-Object System.Security.Principal.SecurityIdentifier($sid)
        $parent=(Get-Item -LiteralPath $Site).Parent
        while($parent -and ($parent.FullName -eq $env:USERPROFILE -or $parent.FullName.StartsWith($env:USERPROFILE + '\', [StringComparison]::OrdinalIgnoreCase))) {
            Grant-SiteTraversal $parent.FullName $serviceSid
            $parent=$parent.Parent
        }
    }
    Grant-SiteAccess $binaryRoot $sid '(OI)(CI)RX'
    Grant-SiteAccess $stateRoot $sid 'RX'
    Grant-SiteAccess "$stateRoot\run" $sid '(OI)(CI)M'
    Grant-SiteAccess $Site $sid '(OI)(CI)RX'
    $cache=Join-Path $Site 'server\.cache'
    if (-not (Test-Path -LiteralPath $cache)) { New-Item -Path $cache -ItemType Directory | Out-Null }
    Confirm-RealDirectory $cache
    Grant-SiteAccess $cache $sid '(OI)(CI)M'
    Grant-SiteAccess $Data $sid 'M'
    Grant-SiteAccess "$Data\storage.key" $sid 'R'
    foreach($sub in @('ilog-db','ebooking','sitc-browser')) {
        $folder=Join-Path $Data $sub
        if (-not (Test-Path -LiteralPath $folder)) { New-Item -Path $folder -ItemType Directory | Out-Null }
        Confirm-RealDirectory $folder
        Grant-SiteAccess $folder $sid '(OI)(CI)M'
    }
    # Permit this Windows user to start and stop this service, never to change
    # the service image, the service account or another service's permissions.
    $sd=(Invoke-ServiceControl @('sdshow',$name) | Where-Object { $_ -match '^D:' } | Select-Object -First 1)
    if (-not $sd -or -not $sd.StartsWith('D:(')) { throw 'Unexpected service permissions' }
    $sd=$sd.Insert(2,"(A;;RPWP;;;$OperatorSid)")
    Invoke-ServiceControl @('sdset',$name,$sd) | Out-Null
    Invoke-ServiceControl @('failure',$name,'reset=','86400','actions=','restart/5000/restart/20000/restart/60000') | Out-Null
    Invoke-ServiceControl @('failureflag',$name,'1') | Out-Null
    Set-Service -Name $name -StartupType Automatic
    Report-ServiceSetup 'REGISTERED'
} catch {
    if ($created) { Set-Service -Name $name -StartupType Disabled -ErrorAction SilentlyContinue }
    Report-ServiceSetup ('ERROR line '+$_.InvocationInfo.ScriptLineNumber+' '+$_.Exception.Message)
    exit 1
}
