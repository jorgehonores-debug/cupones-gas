' Corre reponer_cupones.cmd sin ventana.
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c """ & dir & "\reponer_cupones.cmd""", 0, True
