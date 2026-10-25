; Inno Setup, build.ps1 passes /DAppVersion
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
[Setup]
AppVersion={#AppVersion}
