@echo off
netsh advfirewall firewall delete rule name="TVAPP Port 3000" >nul 2>&1
netsh advfirewall firewall add rule name="TVAPP Port 3000" dir=in action=allow protocol=TCP localport=3000 profile=private,public
netsh advfirewall firewall delete rule name="TVAPP mDNS 5353" >nul 2>&1
netsh advfirewall firewall add rule name="TVAPP mDNS 5353" dir=in action=allow protocol=UDP localport=5353 profile=private,public
if %errorlevel% equ 0 (
  echo [OK] Windows Firewall rules added for TCP 3000 and UDP 5353!
) else (
  echo [ERROR] Please right-click this file and select "Run as administrator".
)
pause
