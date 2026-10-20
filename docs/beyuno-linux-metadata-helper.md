# L2.1 runtime approval and metadata verifier

**Installed and verified on the reviewed Arch machine through a separate owner-approved operation.** Live inspection and the guarded synthetic smoke subsequently passed; final read-only review found `verified_clean` and no operation/recovery locks. See [current milestone evidence and limitations](beyuno-linux-portability.md#accepted-live-milestone-and-evidence-limits). Production beta activation remains NO-GO.

The commands below are the retained installation/rollback reference, not instructions to reinstall or overwrite the existing files. A different machine, upgrade, changed identity or rollback requires separate owner approval and renewed checks. No command here starts/stops containers or executes SQL. The current machine policy and `startup.json` must not be edited. Never run npm, Node, a compiler, repository scripts, or an unreviewed build as root.

## Trust boundary and decision

For this existing instance, retain Vector only under an additional, explicit root-owned capability approval. Excluding Vector/Logflare would reduce the Docker-socket exposure, but reconciling the existing services requires a separately approved lifecycle operation. It is unnecessary for compatibility with the pinned existing container. This exception recognizes an already-present capability; it does not make the Docker API read-only or harden Vector. The rootful Docker socket is a root-equivalent capability even when bind-mounted read-only. Owner/root/Docker operators and the approved Vector image remain trusted.

`assertSafeBind()` is unchanged. Other services cannot use the exception. Vector requires exactly its fixed project name/label/network, running state, approved immutable container ID and image ID, image reference `public.ecr.aws/supabase/vector:0.58.0-alpine`, default user, no privileged mode/added capabilities/devices/host PID or IPC, and exactly one `ro,rprivate` bind from `/run/docker.sock` to `/var/run/docker.sock`. The current root-owned `0660` socket must match approved device/inode values. Missing or changed approval fails closed.

The new approval lives at `/etc/beyuno-linux-fresh-runtime.json`, root-owned `0644`, with canonical root-owned non-writable ancestors. It pins the existing daemon and **unchanged** machine-policy digest, the installed helper digest and the optional Vector capability. It is separate from the original private policy and started receipt. Its example deliberately contains invalid placeholders; observations are never automatically installed as approvals. A new container/image/socket/daemon identity requires renewed owner review. Do not update identities while an operation is pending.

The native helper is installed only at `/usr/local/libexec/beyuno-linux-volume-metadata`, root-owned `0755`, with no setuid/setgid bits. The client verifies its canonical path, ownership, permissions, single-link regular ELF type and SHA-256 against the root-owned approval before using `/usr/bin/sudo -n -- <fixed-helper>`. The sudo executable and all relevant system paths must also be trusted/native. Raw output and stderr remain private to the verifier.

The helper accepts **no arguments or stdin**, requires sudo caller UID 1000 and real/effective UID 0, clears its environment and sets no-new-privileges. It has no shell, subprocess, Docker, network, SQL, directory-listing or file-content reads. Its directory descriptors use `O_PATH|O_DIRECTORY|O_NOFOLLOW`, one fixed component at a time. It inspects only:

- `/`, `/home`, `/home/docker-data`, `/home/docker-data/volumes`;
- `supabase_db_beyuno-linux-fresh` and its `_data` directory;
- `supabase_storage_beyuno-linux-fresh` and its `_data` directory.

The other fixed metadata paths are its own mount namespace and `/proc/self/fd/<its-own-fd>`. All directory filesystems must have the enrolled Arch ext-family magic; the Node verifier separately enforces the complete reviewed mount records and native filesystem rules. Symlinks, redirects, unavailable statx mount IDs, namespace changes and two-pass inode/device/mount/owner/mode changes are rejected. The client validates paths before requesting privileged metadata, compares helper mount IDs/devices to the same mount table and namespace, rejects a changed mount table, and cross-checks every unprivileged-accessible component. DAC-denied components are verified by this trusted implementation rather than skipped. Only the two exact local project volumes with no driver options are accepted. Unsupported layouts fail closed.

These checks are snapshots, not protection against an arbitrary root/Docker operator changing the system afterward. The helper neither certifies database contents nor repairs anything.

## Owner review and unprivileged build

Use an existing Docker-enabled UID-1000 shell in `/home/developer/Projects/beyuno`. Refreshing a shell into an already-assigned group does not require changing system membership. Do not run these steps through `sudo npm` or `sudo node`.

Review these exact sources and the new tests first:

- `scripts/linux-fresh/volume-metadata.c`
- `scripts/linux-fresh/runtime-compatibility.mjs`
- `scripts/linux-fresh/runtime-approval.example.json`
- `scripts/linux-fresh/volume-metadata.sudoers.example`
- `tests/linux-smoke-compatibility.test.mjs` and `tests/linux-volume-metadata-fake.c`

Build as UID 1000, without executing the result:

```sh
set -eu
cd /home/developer/Projects/beyuno
test "$(id -u)" = 1000
beyuno_helper_build=$(mktemp -d /tmp/beyuno-helper-review.XXXXXX)
cc -std=c11 -Wall -Wextra -Werror -O2 -D_FORTIFY_SOURCE=3 \
  -fstack-protector-strong -fPIE -pie -Wl,-z,relro,-z,now \
  scripts/linux-fresh/volume-metadata.c \
  -o "$beyuno_helper_build/beyuno-linux-volume-metadata"
install -m 0600 scripts/linux-fresh/volume-metadata.sudoers.example \
  "$beyuno_helper_build/volume-metadata.sudoers"
```

Keep this shell/build-directory variable for subsequent steps. Stop on any build error. The build directory is owner-only; do not use an untrusted or Windows-backed location. The production executable is not the fake syscall test harness.

Generate a **private review proposal**, not an active approval. This reviewed code runs unprivileged, performs metadata inspection only and prints no IDs, credentials or evidence. It refuses a changed startup/policy/image/socket tuple and writes an exclusive `0600` file outside Git. Its observed identities still require independent owner review, including the image's provenance/digest; do not automatically treat an observed image as trusted.

```sh
node --input-type=module - "$beyuno_helper_build" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {loadMachinePolicy,livePlatform} from './scripts/linux-fresh/startup.mjs';
import {readRecord} from './scripts/linux-fresh/state.mjs';
import {canonicalPath,parseMounts} from './scripts/linux-fresh/provenance.mjs';
import {validateApproval,validateVector} from './scripts/linux-fresh/runtime-compatibility.mjs';
import {PROJECT,sha} from './scripts/linux-fresh/policy.mjs';
try {
  assert.equal(process.getuid(),1000);
  const dir=process.argv[2],s=canonicalPath(dir);
  assert.ok(dir.startsWith('/tmp/beyuno-helper-review.')&&s.isDirectory()&&s.uid===1000&&(s.mode&0o7777)===0o700);
  const binary=join(dir,'beyuno-linux-volume-metadata'),b=canonicalPath(binary);
  assert.ok(b.isFile()&&b.uid===1000&&b.nlink===1&&(b.mode&0o022)===0);
  const bytes=readFileSync(binary);assert.ok(bytes.subarray(0,4).equals(Buffer.from([127,69,76,70])));
  const policy=loadMachinePolicy(),p=livePlatform(policy,{running:true}),r=readRecord('startup.json');
  assert.equal(r.status,'started');assert.equal(r.daemonId,policy.daemonId);assert.equal(r.policyDigest,sha(JSON.stringify(policy)));
  for(const name of ['operation.lock','smoke.json','recovery.lock'])assert.equal(readRecord(name),null);
  const c=JSON.parse(p.docker(['inspect','supabase_vector_'+PROJECT]))[0];
  const socket=lstatSync('/run/docker.sock',{bigint:true});
  const proposal={schema:1,project:PROJECT,daemonId:policy.daemonId,policyDigest:r.policyDigest,helperSha256:sha(bytes),
    vector:{containerId:c.Id,imageId:c.Image,socket:{device:socket.dev.toString(),inode:socket.ino.toString()}}};
  validateApproval(proposal,policy);validateVector(c,proposal,parseMounts(p.facts.mountinfo));
  writeFileSync(join(dir,'runtime-approval.json'),JSON.stringify(proposal,null,2)+'\n',{mode:0o600,flag:'wx'});
  console.log('Private review proposal created; it is not active approval.');
} catch {
  console.error('Proposal refused. Preserve existing state; review locally without publishing private evidence.');process.exitCode=1;
}
NODE
```

Review the private proposal locally. Do not post it or raw Docker inspections in logs. Approving it means explicitly accepting the existing Vector Docker capability and trusting the reviewed native verifier. Neither this proposal nor any existing startup receipt substitutes for that approval.

## Installation after separate owner approval

These commands were **not executed during L2.1 implementation**; installation later completed through the separate owner operation noted above. For any newly approved installation, verify `/etc`, `/etc/sudoers.d`, `/usr/local` and `/usr/local/libexec` are canonical root-owned native directories without group/world write permissions. If `libexec` is absent, separately authorize creating only that root-owned `0755` directory. Stop if any destination already exists or is a symlink; this is not an automatic upgrade procedure. Keep the approved build and proposal immutable during installation and compare their identities to the installed copies before permitting use.

Run in a shell that stops on error:

```sh
set -eu
test ! -e /usr/local/libexec/beyuno-linux-volume-metadata
test ! -L /usr/local/libexec/beyuno-linux-volume-metadata
test ! -e /etc/beyuno-linux-fresh-runtime.json
test ! -L /etc/beyuno-linux-fresh-runtime.json
test ! -e /etc/sudoers.d/beyuno-fresh-metadata
test ! -L /etc/sudoers.d/beyuno-fresh-metadata
visudo -cf "$beyuno_helper_build/volume-metadata.sudoers"
sudo install -o root -g root -m 0755 \
  "$beyuno_helper_build/beyuno-linux-volume-metadata" \
  /usr/local/libexec/beyuno-linux-volume-metadata
sudo install -o root -g root -m 0644 \
  "$beyuno_helper_build/runtime-approval.json" \
  /etc/beyuno-linux-fresh-runtime.json
```

Before granting sudo access, compare the installed bytes and root metadata with the approved build/proposal. This check is unprivileged and does not execute the helper:

```sh
node --input-type=module - "$beyuno_helper_build" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {canonicalPath,parseMounts} from './scripts/linux-fresh/provenance.mjs';
import {trustedRootFile,APPROVAL,HELPER,loadRuntimeApproval} from './scripts/linux-fresh/runtime-compatibility.mjs';
import {loadMachinePolicy} from './scripts/linux-fresh/startup.mjs';
import {sha} from './scripts/linux-fresh/policy.mjs';
try {
const mounts=parseMounts(readFileSync('/proc/self/mountinfo','utf8'));
trustedRootFile(HELPER,mounts,{mode:0o755});trustedRootFile(APPROVAL,mounts,{mode:0o644});
const dir=process.argv[2];canonicalPath(dir);
assert.ok(readFileSync(APPROVAL).equals(readFileSync(join(dir,'runtime-approval.json'))));
assert.ok(readFileSync(HELPER).equals(readFileSync(join(dir,'beyuno-linux-volume-metadata'))));
assert.equal(sha(readFileSync(HELPER)),loadRuntimeApproval(loadMachinePolicy()).helperSha256);
console.log('Installed identities and ownership verified; helper not executed.');
} catch {
  console.error('Installed identity verification refused; preserve state and review privately.');process.exitCode=1;
}
NODE
```

Only after that succeeds, install the reviewed no-argument sudoers rule:

```sh
sudo install -o root -g root -m 0440 \
  "$beyuno_helper_build/volume-metadata.sudoers" \
  /etc/sudoers.d/beyuno-fresh-metadata
sudo visudo -cf /etc/sudoers.d/beyuno-fresh-metadata
sudo visudo -c
```

The `""` argument restriction, `NOSETENV`, fixed executable and in-program checks are intentional. Never grant `sudo docker`, `sudo node`, a repository script, arbitrary paths/arguments, or a generic metadata/command interface. No Docker/containerd configuration, daemon restart, group change or storage permission change is needed.

## Exact next read-only verification

After installation/approval, from the repository in a Docker-enabled UID-1000 shell:

```sh
npm run linux:fresh:inspect
```

This validates live daemon/storage provenance, the started receipt, approval, Vector, fixed project volumes via the helper, project network, staged runtime input hashes, all migrations and local operation eligibility. It performs no SQL and creates no receipt/lock/audit file. It prints sanitized statuses only. Missing helper/approval, stale identities, unsupported namespace/kernel/filesystem or sudo denial yields NO-GO with SQL marked `not_reached`.

**Do not run `linux:fresh:preflight` or `linux:fresh:start` against this already-started instance**: the fresh-start non-reuse contract intentionally rejects its receipt/resources. Do not run smoke or verify-clean as part of this read-only verification.

An inspect pass is only conditional readiness for a separately owner-authorized synthetic smoke run. It does not establish zero Auth users, database cleanliness, SQL rollback, or publication state; those remain guarded SQL preconditions when/if smoke is later authorized. L2.1's implementation-time recommendation was **NO-GO** until owner approval/installation and real read-only inspection succeeded; those prerequisites and the guarded smoke have since completed on the reviewed machine. No receipt/lock should be deleted to obtain a pass.

## Rollback after separate owner approval

Only if these were new installations and their hashes/ownership still match the reviewed artifacts, remove exactly the new sudoers rule, approval and native binary:

```sh
sudo rm -- /etc/sudoers.d/beyuno-fresh-metadata
sudo visudo -c
sudo rm -- /etc/beyuno-linux-fresh-runtime.json
sudo rm -- /usr/local/libexec/beyuno-linux-volume-metadata
```

Do not remove Docker resources, directories under `/home/docker-data`, any source/staged SQL, machine policy, started receipt, smoke/recovery records or prior audit. Do not overwrite/delete an unknown previous installation. Removing the verifier/approval restores fail-closed NO-GO; it does not undo Vector's pre-existing socket capability or affect database data. Reconciliation of optional services is a different owner-approved lifecycle plan and must preserve the current database and receipts; L2.1 does not execute it.
