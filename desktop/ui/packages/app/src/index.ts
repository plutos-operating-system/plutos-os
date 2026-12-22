// @plutos/app: what an app's page is built from. The app frame (startApp),
// the client that calls the host, and, by path, the PAP provider
// (@plutos/app/pap/…), the components (@plutos/app/components/…) and the
// style sheets (@plutos/app/base.css).
export { startApp, type AppApi } from "./frame";
export { appCall, call, embedded } from "./appbridge";
