/* Owner-reviewed installation only. No arguments, input, file contents or child processes.
 * O_PATH walks inspect directory metadata; the only other paths are fixed proc metadata.
 * Never execute a repository build as root. Install and verify an immutable root-owned copy.
 */
#define _GNU_SOURCE
#include <fcntl.h>
#include <inttypes.h>
#include <linux/stat.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>
#include <sys/vfs.h>
#include <unistd.h>

static const char *paths[] = {
 "/", "/home", "/home/docker-data", "/home/docker-data/volumes",
 "/home/docker-data/volumes/supabase_db_beyuno-linux-fresh",
 "/home/docker-data/volumes/supabase_db_beyuno-linux-fresh/_data",
 "/home/docker-data/volumes/supabase_storage_beyuno-linux-fresh",
 "/home/docker-data/volumes/supabase_storage_beyuno-linux-fresh/_data"
};
enum { COUNT = sizeof(paths) / sizeof(paths[0]) };
static const int parents[] = {-1, 0, 1, 2, 3, 4, 3, 6};
static const char *names[] = {"/", "home", "docker-data", "volumes",
 "supabase_db_beyuno-linux-fresh", "_data", "supabase_storage_beyuno-linux-fresh", "_data"};

static void refuse(void) { fputs("metadata_verification_refused\n", stderr); exit(1); }
static void collect(struct statx out[COUNT]) {
 int fds[COUNT];
 for (int i = 0; i < COUNT; i++) {
  fds[i] = openat(i == 0 ? AT_FDCWD : fds[parents[i]], names[i],
                 O_PATH | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fds[i] < 0) refuse();
  struct statfs fs;
  /* This enrolled Arch profile is ext4. Never descend through another filesystem. */
  if (fstatfs(fds[i], &fs) != 0 || fs.f_type != 0xef53) refuse();
  if (statx(fds[i], "", AT_EMPTY_PATH | AT_SYMLINK_NOFOLLOW,
            STATX_BASIC_STATS | STATX_MNT_ID, &out[i]) != 0) refuse();
  if ((out[i].stx_mask & (STATX_TYPE | STATX_MODE | STATX_UID | STATX_GID | STATX_INO | STATX_MNT_ID))
      != (STATX_TYPE | STATX_MODE | STATX_UID | STATX_GID | STATX_INO | STATX_MNT_ID)) refuse();
  if (!S_ISDIR(out[i].stx_mode)) refuse();
  char link[64], resolved[512];
  int n = snprintf(link, sizeof(link), "/proc/self/fd/%d", fds[i]);
  if (n < 0 || (size_t)n >= sizeof(link)) refuse();
  ssize_t size = readlink(link, resolved, sizeof(resolved) - 1);
  if (size < 0 || (size_t)size >= sizeof(resolved) - 1) refuse();
  resolved[size] = '\0';
  if (strcmp(resolved, paths[i]) != 0) refuse();
 }
 for (int i = COUNT - 1; i >= 0; i--) if (close(fds[i]) != 0) refuse();
}

int main(int argc, char **argv) {
 (void)argv;
 const char *caller = getenv("SUDO_UID");
 if (argc != 1 || getuid() != 0 || geteuid() != 0 || !caller || strcmp(caller, "1000")) refuse();
 if (clearenv() != 0 || prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) refuse();
 close(STDIN_FILENO);
 struct stat ns_before, ns_after;
 struct statx before[COUNT], after[COUNT];
 if (stat("/proc/self/ns/mnt", &ns_before) != 0) refuse();
 collect(before); collect(after);
 if (stat("/proc/self/ns/mnt", &ns_after) != 0 ||
     ns_before.st_dev != ns_after.st_dev || ns_before.st_ino != ns_after.st_ino) refuse();
 for (int i = 0; i < COUNT; i++) {
  if (before[i].stx_ino != after[i].stx_ino || before[i].stx_mnt_id != after[i].stx_mnt_id ||
      before[i].stx_dev_major != after[i].stx_dev_major || before[i].stx_dev_minor != after[i].stx_dev_minor ||
      before[i].stx_mode != after[i].stx_mode || before[i].stx_uid != after[i].stx_uid ||
      before[i].stx_gid != after[i].stx_gid) refuse();
 }
 printf("{\"schema\":1,\"namespace\":{\"device\":\"%ju\",\"inode\":\"%ju\"},\"paths\":[",
        (uintmax_t)ns_before.st_dev, (uintmax_t)ns_before.st_ino);
 for (int i = 0; i < COUNT; i++) {
  printf("%s{\"path\":\"%s\",\"device\":\"%u:%u\",\"inode\":\"%" PRIu64
         "\",\"mountId\":%" PRIu64 ",\"mode\":%u,\"uid\":%u,\"gid\":%u}",
         i ? "," : "", paths[i], after[i].stx_dev_major, after[i].stx_dev_minor,
         (uint64_t)after[i].stx_ino, (uint64_t)after[i].stx_mnt_id,
         (unsigned)after[i].stx_mode, after[i].stx_uid, after[i].stx_gid);
 }
 if (fputs("]}\n", stdout) == EOF || fflush(stdout) != 0) return 1;
 return 0;
}
