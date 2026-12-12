; Extra steps of the Photobooth installer (DEC-025; digiCamControl no longer bundled, DEC-060). Included by electron-builder's NSIS script.

!ifndef STARTER_SETTINGS
  !define STARTER_SETTINGS "${PROJECT_DIR}\installer\starter-settings.json"
!endif
!ifndef SETTINGS_DIR
  !define SETTINGS_DIR "$APPDATA\photobooth"
!endif

!macro customInstall
  ; --- settings: a local.json next to the installer (USB drive) wins, otherwise a starter file without any key
  CreateDirectory "${SETTINGS_DIR}"
  ${If} ${FileExists} "${SETTINGS_DIR}\local.json"
    ${If} ${FileExists} "$EXEDIR\local.json"
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "เครื่องนี้มีไฟล์ตั้งค่าอยู่แล้ว$\r$\n$\r$\nต้องการใช้ local.json ที่อยู่ข้างตัวติดตั้งแทนหรือไม่?$\r$\n(ไฟล์เดิมจะเก็บไว้เป็น local.json.old)" /SD IDNO IDNO photobooth_settings_done
      Delete "${SETTINGS_DIR}\local.json.old"
      Rename "${SETTINGS_DIR}\local.json" "${SETTINGS_DIR}\local.json.old"
      CopyFiles /SILENT "$EXEDIR\local.json" "${SETTINGS_DIR}\local.json"
    ${EndIf}
  ${ElseIf} ${FileExists} "$EXEDIR\local.json"
    CopyFiles /SILENT "$EXEDIR\local.json" "${SETTINGS_DIR}\local.json"
  ${Else}
    File "/oname=${SETTINGS_DIR}\local.json" "${STARTER_SETTINGS}"
  ${EndIf}
  photobooth_settings_done:
  CreateShortCut "$SMPROGRAMS\Photobooth ตั้งค่า.lnk" "$SYSDIR\notepad.exe" '"${SETTINGS_DIR}\local.json"'
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\Photobooth ตั้งค่า.lnk"
!macroend
