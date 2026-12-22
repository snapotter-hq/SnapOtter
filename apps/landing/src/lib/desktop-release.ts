/**
 * Whether the desktop installers are published on dl.snapotter.com.
 *
 * While false, the nav has no "Download the app" link and /download says the apps are
 * coming and points at Docker, because every installer link there would 404. Set it to
 * true once latest.json and the latest/ aliases answer 200.
 */
export const DESKTOP_RELEASED: boolean = false;
