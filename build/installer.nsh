; Mise a jour lancee par le launcher (--updated) : une petite fenetre de progression, sans aucune page a valider
; (meme si l'ancien launcher demande une installation muette), puis le launcher se rouvre tout seul.
; La premiere installation garde son assistant.
!macro customInit
  ${if} ${isUpdated}
    SetSilent normal
    SetAutoClose true
  ${endif}
!macroend

!macro customInstallMode
  ${if} ${isUpdated}
    ; On garde le mode de l installation existante : pas de page "pour qui installer".
    ${if} $hasPerMachineInstallation == "1"
    ${andIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${elseIf} $hasPerUserInstallation == "1"
    ${andIf} $hasPerMachineInstallation == "0"
      StrCpy $isForceCurrentInstall "1"
    ${endIf}
  ${endIf}
!macroend

!macro customPageAfterChangeDir
  Function InstFilesShowUpdated
    ${if} ${isUpdated}
      !insertmacro MUI_HEADER_TEXT "Mise a jour du launcher" "Installation en cours, le launcher se rouvrira tout seul."
    ${endif}
  FunctionEnd
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW InstFilesShowUpdated
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function SkipFinishWhenUpdated
    ${if} ${isUpdated}
      Call StartApp
      Abort
    ${endif}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipFinishWhenUpdated
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend
