// The made-app window's own page. A made app normally loads its own
// index.html (the host points the view at the app's current version), so this
// page shows only when the app could not be started.
import { startApp } from "@plutos/app";

startApp(() => (
  <main>
    <p>This app can't be opened right now.</p>
  </main>
));
