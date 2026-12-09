# PR Author para Orca

Muestra el autor del PR de la rama del worktree activo en la barra de estado. Haz clic en el
ítem para actualizarlo; también se actualiza al cambiar de workspace y cada dos minutos.

## Desarrollo

Requiere Orca 1.4.248 o posterior, Node.js 22.12 o posterior, npm, Git y `gh` autenticado en GitHub o GitHub
Enterprise (`gh auth login`). Para compilar y cargar:

```sh
npm install
npm run typecheck
npm test
npm run build
npm run validate
orca plugin dev load . --json
```

Orca solicita aprobación para `trusted-worker`, que ejecuta código Node con los permisos del
usuario, y para `workspace:read`. `statusBar.update` no requiere una capability separada en esta
versión. Revisa los permisos que muestra Orca y aprueba el plugin desde Settings → Plugins o con
el comando exacto que Orca proporcione. Logs: `orca plugin logs local.pr-author --json`.

El worker ejecuta `gh` y `git` en worktrees locales. En SSH ejecuta `gh` remotamente; si no está
instalado o autenticado allí, obtiene `origin` remoto y consulta con el `gh` local. El host de
GitHub debe ser accesible y estar autenticado donde se ejecute `gh`. El fallback por rama consulta
el repositorio `origin` y puede no localizar PRs de forks cuyo destino sea otro repositorio.

## Destinos remotos

El CLI de Orca no expone los parámetros de conexión SSH. Para un host `ssh:` el plugin reconoce
automáticamente un nombre que coincida exactamente con un `Host` explícito de `~/.ssh/config`.
Para otros hosts, incluidos servidores emparejados `runtime:`, crea
`~/.config/orca-pr-author/hosts.json` con los IDs exactos que muestra Orca en el tooltip:

```json
{
  "ssh:ID-DE-ORCA": { "destination": "mi-alias-ssh" },
  "runtime:ID-DEL-SERVIDOR": {
    "destination": "usuario@servidor",
    "port": 22,
    "identityFile": "/ruta/a/clave"
  }
}
```

`port` e `identityFile` son opcionales; también puedes definirlos en la configuración SSH.
El directorio del worktree debe existir en el destino indicado. SSH usa `BatchMode=yes`, por
lo que la autenticación y las claves de host deben estar configuradas sin interacción. El plugin
no adivina conexiones de servidores emparejados; si falta un mapa, muestra un aviso discreto.
