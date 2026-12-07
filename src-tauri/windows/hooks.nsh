; NoryxGUI installer hooks (included by Tauri's NSIS template).
;
; Adds "Open with NoryxGUI" to the File Explorer context menu for folders and for the
; background of an open folder. SHCTX writes to HKCU for per-user installs and to HKLM
; for per-machine installs, matching the rest of the installer. Everything is removed
; again on uninstall.

!define NORYX_DIR_KEY "Software\Classes\Directory\shell\NoryxGUI"
!define NORYX_BG_KEY "Software\Classes\Directory\Background\shell\NoryxGUI"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${NORYX_DIR_KEY}" "" "Open with NoryxGUI"
  WriteRegStr SHCTX "${NORYX_DIR_KEY}" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "${NORYX_DIR_KEY}\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%V$\""

  WriteRegStr SHCTX "${NORYX_BG_KEY}" "" "Open with NoryxGUI"
  WriteRegStr SHCTX "${NORYX_BG_KEY}" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "${NORYX_BG_KEY}\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%V$\""

  ; Tell Explorer the context menu changed.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey SHCTX "${NORYX_DIR_KEY}"
  DeleteRegKey SHCTX "${NORYX_BG_KEY}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
