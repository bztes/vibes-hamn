<script lang="ts">
	import {
		CircleAlert,
		CircleCheck,
		CirclePause,
		Eraser,
		LockOpen,
		ShieldCheck
	} from '@lucide/svelte';
	import { getRepository, repositoryMaintenance } from './restic.remote';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import { openJob } from '#lib/components/app/jobs.svelte.js';
	import { confirm } from '#lib/components/ui/confirm.svelte.js';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { parseRepository } from './restic';
	import RepositoryForm from './RepositoryForm.svelte';

	let { name }: { name: string } = $props();

	const repo = $derived(await getRepository(name));
	const restic = $derived(repo.restic);
	const info = $derived(parseRepository(repo.repository));
	const ready = $derived(restic.state === 'ready');
	const settings = $derived({ retention: repo.retention, pruneSchedule: repo.pruneSchedule });
	// re-mount the form whenever the stored settings change
	const key = $derived(JSON.stringify(settings));

	type Kind = 'unlock' | 'unlock-all' | 'check' | 'prune';
	let running = $state<Kind | null>(null);

	async function start(kind: Kind) {
		running = kind;
		try {
			openJob((await repositoryMaintenance({ name, kind })).jobId);
		} catch (e) {
			toast.error('Could not start the job', e);
		} finally {
			running = null;
		}
	}

	async function unlock() {
		const ok = await confirm({
			title: 'Remove stale locks?',
			description:
				'A crashed backup, prune or restore can leave a lock behind that blocks the repository for every project. Only stale locks are removed: older than 30 minutes or of a process that no longer runs.',
			confirmLabel: 'Unlock',
			checkbox: 'Remove all locks — only when no backup or prune is running'
		});
		if (ok) await start(ok.checked ? 'unlock-all' : 'unlock');
	}

	async function prune() {
		const ok = await confirm({
			title: 'Prune the repository now?',
			description:
				'Removes the data of forgotten snapshots. Can take a while, backups wait until it is done.',
			confirmLabel: 'Prune'
		});
		if (ok) await start('prune');
	}
</script>

<div class="grid gap-5">
	{#if restic.state === 'stopped'}
		<Alert icon={CirclePause} title="Restic is not running">
			{#if restic.container}
				The container <code class="font-mono text-xs">{restic.container.name}</code> is
				{restic.container.state}.
			{:else}
				The project is not deployed.
			{/if}
			No backups run until it is started.
		</Alert>
	{/if}
	{#if restic.error}
		<Alert tone="danger" icon={CircleAlert} title="The backups could not be scheduled">
			Check <code class="font-mono text-xs">conf/profiles.yaml</code>.
			<ErrorOutput plain class="mt-2" text={restic.error} />
		</Alert>
	{/if}

	{#if repo.parseError}
		<Alert tone="danger" icon={CircleAlert} title="profiles.yaml could not be read">
			{repo.parseError}. Fix it in the
			<a href="/projects/{name}/files" class="text-link hover:underline">Files tab</a>.
		</Alert>
	{:else}
		<Card title="Repository" description="Where the backups of all projects are stored.">
			<div class="grid gap-3 text-sm">
				{#if info}
					<p class="flex items-start gap-1.5 text-zinc-600 dark:text-zinc-400">
						<CircleCheck class="mt-0.5 size-4 shrink-0 text-emerald-500" />
						<span>
							<span class="font-medium text-zinc-700 dark:text-zinc-300">{info.label}</span>
							<code class="font-mono text-xs break-all">{info.location}</code>
						</span>
					</p>
				{:else}
					<p class="text-zinc-500">No repository in conf/profiles.yaml.</p>
				{/if}
				<p class="text-xs text-zinc-500">
					The repository and its password (<code class="font-mono">conf/password</code>) are set
					when the repository is created. To move it, edit
					<code class="font-mono">conf/profiles.yaml</code> in the
					<a href="/projects/{name}/files" class="text-link hover:underline">Files tab</a> — a
					folder on this host also has to be mounted in compose.yaml. Credentials of remote
					repositories go into <code class="font-mono">.env</code>.
				</p>
			</div>
		</Card>

		{#key key}
			<RepositoryForm {name} {settings} />
		{/key}
	{/if}

	<Card title="Maintenance" description="Runs on the whole repository, for all projects.">
		<div class="grid gap-4">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div class="grid gap-0.5">
					<p class="text-sm font-medium text-zinc-800 dark:text-zinc-200">Check</p>
					<p class="text-xs text-zinc-500">Verifies the structure of the repository.</p>
				</div>
				<Button
					size="sm"
					onclick={() => start('check')}
					loading={running === 'check'}
					disabled={!ready || !!running}><ShieldCheck /> Check</Button
				>
			</div>
			{#if repo.retention}
				<div class="flex flex-wrap items-center justify-between gap-3">
					<div class="grid gap-0.5">
						<p class="text-sm font-medium text-zinc-800 dark:text-zinc-200">Prune</p>
						<p class="text-xs text-zinc-500">
							Frees the space of forgotten snapshots now instead of on schedule.
						</p>
					</div>
					<Button
						size="sm"
						onclick={prune}
						loading={running === 'prune'}
						disabled={!ready || !!running}><Eraser /> Prune now</Button
					>
				</div>
			{/if}
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div class="grid gap-0.5">
					<p class="text-sm font-medium text-zinc-800 dark:text-zinc-200">Remove stale locks</p>
					<p class="text-xs text-zinc-500">
						After a crash, a leftover lock makes backups wait or fail with "repository is already
						locked".
					</p>
				</div>
				<Button
					size="sm"
					onclick={unlock}
					loading={running?.startsWith('unlock')}
					disabled={!ready || !!running}><LockOpen /> Unlock</Button
				>
			</div>
		</div>
	</Card>
</div>
