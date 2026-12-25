/**
 * Jaga proses tetap hidup kalau ada promise yang lupa di-`catch`.
 * Error sinkron yang tak tertangkap tetap mematikan proses karena kondisinya sudah tidak aman; jalankan bot dengan pm2 supaya hidup lagi sendiri.
 */
export const crashGuard = (log = e => console.error('[habibih] promise tidak tertangani:', e)) => {
    process.on('unhandledRejection', log);
};
