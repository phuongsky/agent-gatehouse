# Testing

```
npm ci
npm run typecheck
npm test
npm run build
```

Executor tests create temporary git repositories and need `git` on PATH. CI runs Ubuntu, Windows and macOS on Node 20 and 22.
