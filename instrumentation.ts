export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSnapshotScheduler } = await import("./lib/snapshots");
    startSnapshotScheduler();
  }
}
