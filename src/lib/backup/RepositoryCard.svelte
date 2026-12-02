<script lang="ts">
	import { Eraser, KeyRound, LockOpen, ShieldCheck, Trash2 } from '@lucide/svelte';
	import {
		removeBackupRepository,
		repositoryMaintenance,
		revealRepositoryPassword
	} from './backup.remote';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import { openJob } from '#lib/components/app/jobs.svelte.js';
	import { confirm } from '#lib/components/ui/confirm.svelte.js';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { parseRepository, type Maintenance, type RepositoryConfig } from './restic';
	import RepositoryForm from './RepositoryForm.svelte';

	let {
		repo
	}: {
		repo: RepositoryConfig & { envKeys: string[]; projects: string[] };
	} = $props();

	const info = $derived(parseRepository(repo.repository));
	const settings = $derived({ retention: repo.retention, pruneSchedule: repo.pruneSchedule });
	// re-mount the form whenever the stored settings change
	const key = $derived(JSON.stringify(settings));

	let running = $state<Maintenance | null>(null);
	let removing = $state(false);
	let password = $state<string | null>(null);

	async function start(kind: Maintenance) {
		running = kind;
		try {
			openJob((await repositoryMaintenance({ repository: repo.name, kind })).jobId);
		} catch (e) {
			toast.error('Could not start the job', e);
		} finally {
			running = null;
		}
	}

	async function unlock() {
		const ok = await confirm({
			title: `Remove stale locks of ${repo.name}?`,
			description:
				'A crashed backup, prune or restore can leave a lock behind that blocks the repository for every project. Only stale locks are removed: older than 30 minutes or of a process that no longer runs.',
			confirmLabel: 'Unlock',
			checkbox: 'Remove all locks — only when no backup or prune is running'
		});
		if (ok) await start(ok.checked ? 'unlock-all' : 'unlock');
	}

	async function prune() {
		const ok = await confirm({
			title: `Prune ${repo.name} now?`,
			description:
				'Removes the data of forgotten snapshots. Can take a while, backups wait until it is done.',
			confirmLabel: 'Prune'
		});
		if (ok) await start('prune');
	}

	async function reveal() {
		try {
			password = (await revealRepositoryPassword(repo.name)).password;
		} catch (e) {
			toast.error('Could not read the password', e);
		}
	}

	async function remove() {
		const used = repo.projects.length
			? ` ${repo.projects.join(', ')} ${repo.projects.length === 1 ? 'is' : 'are'} no longer backed up to it.`
			: '';
		const ok = await confirm({
			title: `Remove repository ${repo.name}?`,
			description: `Hamn forgets the repository and its password.${used} The snapshots stay in the repository: keep a copy of the password to restore them.`,
			confirmLabel: 'Remove',
			danger: true
		});
		if (!ok) return;
		removing = true;
		try {
			await removeBackupRepository(repo.name);
			toast.success(`Repository ${repo.name} removed`);
		} catch (e) {
			toast.error('Could not remove the repository', e);
		} finally {
			removing = false;
		}
	}
</script>

<Card title={repo.name} description={info ? `${info.label} · ${info.location}` : repo.repository}>
	{#snippet actions()}
		<Button
			size="icon-sm"
			variant="ghost"
			title="Check"
			aria-label="Check {repo.name}"
			onclick={() => start('check')}
			loading={running === 'check'}
			disabled={!!running}><ShieldCheck /></Button
		>
		{#if repo.retention}
			<Button
				size="icon-sm"
				variant="ghost"
				title="Prune now"
				aria-label="Prune {repo.name} now"
				onclick={prune}
				loading={running === 'prune'}
				disabled={!!running}><Eraser /></Button
			>
		{/if}
		<Button
			size="icon-sm"
			variant="ghost"
			title="Remove stale locks"
			aria-label="Remove stale locks of {repo.name}"
			onclick={unlock}
			loading={running?.startsWith('unlock')}
			disabled={!!running}><LockOpen /></Button
		>
		<Button
			size="icon-sm"
			variant="ghost"
			title="Show password"
			aria-label="Show the password of {repo.name}"
			onclick={reveal}><KeyRound /></Button
		>
		<Button
			size="icon-sm"
			variant="ghost"
			title="Remove repository"
			aria-label="Remove repository {repo.name}"
			onclick={remove}
			loading={removing}><Trash2 /></Button
		>
	{/snippet}

	<div class="grid gap-5">
		<p class="text-xs text-zinc-500">
			{#if repo.projects.length}
				Backs up {repo.projects.join(', ')}.
			{:else}
				No project is backed up to this repository.
			{/if}
			{#if repo.envKeys.length}
				Environment: <code class="font-mono">{repo.envKeys.join(', ')}</code>.
			{/if}
		</p>
		{#key key}
			<RepositoryForm repository={repo.name} {settings} />
		{/key}
	</div>
</Card>

<Dialog open={password !== null} onclose={() => (password = null)} title="Password of {repo.name}">
	<div class="grid gap-3">
		<code
			class="rounded-md bg-zinc-100 px-3 py-2 font-mono text-sm break-all select-all dark:bg-zinc-800"
			>{password}</code
		>
		<p class="text-xs text-zinc-500">
			Keep a copy somewhere else: the snapshots can't be restored without it.
		</p>
	</div>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (password = null)}>Close</Button>
	{/snippet}
</Dialog>
