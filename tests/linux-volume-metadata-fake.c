/* Unprivileged fake syscall harness. Never install this test binary. */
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
static const char *scenario;
static int stat_calls, namespace_calls;
static int fake_openat(int,const char *,int,...);
static int fake_statx(int,const char *,int,unsigned,struct statx *);
static int fake_statfs(int,struct statfs *);
static int fake_stat(const char *,struct stat *);
static ssize_t fake_readlink(const char *,char *,size_t);
static uid_t fake_uid(void);
static char *fake_getenv(const char *);
static int fake_clearenv(void){return 0;}
static int fake_close(int fd){(void)fd;return 0;}
static int fake_prctl(int op,...){return op==PR_SET_NO_NEW_PRIVS?0:-1;}
#define openat fake_openat
#define statx(...) fake_statx(__VA_ARGS__)
#define fstatfs fake_statfs
#define stat(...) fake_stat(__VA_ARGS__)
#define readlink fake_readlink
#define getuid fake_uid
#define geteuid fake_uid
#define getenv fake_getenv
#define clearenv fake_clearenv
#define close fake_close
#define prctl fake_prctl
#define main helper_main
#include "../scripts/linux-fresh/volume-metadata.c"
#undef main
#undef statx
#undef stat
#undef getuid

static int fake_openat(int parent,const char *name,int flags,...) {
 if(flags!=(O_PATH|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC))return -1;
 for(int i=0;i<COUNT;i++)if(parent==(i==0?AT_FDCWD:100+parents[i])&&!strcmp(name,names[i])) {
  if(!strcmp(scenario,"symlink")&&i==4)return -1;
  return 100+i;
 }
 return -1;
}
static int fake_statx(int fd,const char *path,int flags,unsigned mask,struct statx *out) {
 if(fd<100||fd>=100+COUNT||*path||flags!=(AT_EMPTY_PATH|AT_SYMLINK_NOFOLLOW)||!(mask&STATX_MNT_ID))return -1;
 int i=fd-100;
 memset(out,0,sizeof(*out));out->stx_mask=STATX_BASIC_STATS|STATX_MNT_ID;
 out->stx_ino=(uint64_t)(100+i);out->stx_mnt_id=i==0?1:2;out->stx_mode=S_IFDIR|0700;
 out->stx_dev_major=8;out->stx_dev_minor=i==0?5:6;
 if(!strcmp(scenario,"race")&&stat_calls>=COUNT)out->stx_ino++;
 if(!strcmp(scenario,"no-mount-id"))out->stx_mask&=~STATX_MNT_ID;
 stat_calls++;return 0;
}
static int fake_statfs(int fd,struct statfs *out) {
 if(fd<100||fd>=100+COUNT)return -1;
 memset(out,0,sizeof(*out));out->f_type=!strcmp(scenario,"filesystem")?0x5346544e:0xef53;return 0;
}
static int fake_stat(const char *path,struct stat *out) {
 if(strcmp(path,"/proc/self/ns/mnt"))return -1;
 memset(out,0,sizeof(*out));out->st_dev=5;out->st_ino=7;
 if(!strcmp(scenario,"namespace")&&namespace_calls)out->st_ino++;
 namespace_calls++;return 0;
}
static ssize_t fake_readlink(const char *path,char *out,size_t max) {
 int fd=0,n=0;if(sscanf(path,"/proc/self/fd/%d%n",&fd,&n)!=1||path[n]||fd<100||fd>=100+COUNT)return -1;
 const char *value=!strcmp(scenario,"redirect")?"/protected":paths[fd-100];size_t len=strlen(value);
 if(len>max)return -1;
 memcpy(out,value,len);return (ssize_t)len;
}
static uid_t fake_uid(void){return !strcmp(scenario,"unprivileged")?1000:0;}
static char *fake_getenv(const char *name){return !strcmp(name,"SUDO_UID")?(!strcmp(scenario,"caller")?"0":"1000"):NULL;}
int main(int argc,char **argv) {
 if(getuid()==0||argc!=2)return 99; /* The harness itself must never run as root. */
 scenario=argv[1];
 return helper_main(!strcmp(scenario,"arguments")?2:1,argv);
}
