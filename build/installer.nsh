; Mise a jour lancee par le launcher (--updated) : tout se reinstalle sans aucune page,
; au meme endroit et avec les memes choix. La premiere installation garde son assistant.
!macro customInit
  ${if} ${isUpdated}
    SetSilent silent
  ${endif}
!macroend
