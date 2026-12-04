# qwc2-orbit3dm

- `npm run dev` startet unter Node 22 den Webpack-Dev-Server. `npm run setup` bereitet bei Bedarf die gepinnten Frontend-Abhängigkeiten und die QWC-Iconfont vor.
- `frontend/plugins/Orbit3DM/Orbit3DM.jsx` ist der Plugin-Einstieg. Der Ordner enthält auch SDK-Adapter, LV95-Helfer und Styles. `examples/sdk/` enthält die eigenständige Versuchsanwendung. Der Dev-Proxy bindet öffentliche Solothurner Karten- und Suchdienste ein. Die SOGIS-Einbindung steht in [docs/sogis-integration.md](docs/sogis-integration.md).
- Die geschützte Publikation verwendet den persönlichen Login im Orbit-Viewer. Repo und Browser-Bundle enthalten für Solothurn die Publikationskonfiguration.
- Bei QWC2- oder SDK-Arbeit den Skill [qwc2-integration](.agents/skills/qwc2-integration/SKILL.md) verwenden. Vor der Abnahme [simplify-change](.agents/skills/simplify-change/SKILL.md) und bei der Prüfung [review-change](.agents/skills/review-change/SKILL.md) anwenden.
- `ORBIT_PROFILE=fixture` dient dem Solothurner Browserablauf ohne Zugangsdaten. `ORBIT_PROFILE=bentley` nutzt die öffentliche Bentley-Demo für Rendering und SDK-Ereignisse. Im Review die tatsächliche Bildquelle nennen.
- `npm test`, `npm run test:browser` und `npm run build` prüfen Node-Tests, das QWC2-Fixture im Chromium und den statischen Build. Für den Browsertest einmal `npm --prefix frontend exec -- playwright-core install --only-shell chromium` ausführen.
