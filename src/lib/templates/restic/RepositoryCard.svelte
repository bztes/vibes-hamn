<script lang="ts">
	import { CircleAlert, Eraser, LockOpen, ShieldCheck, Trash2 } from '@lucide/svelte';
	import { removeRepositoryFrom, repositoryMaintenance } from './restic.remote';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import { openJob } from '#lib/components/app/jobs.svelte.js';
	import { confirm } from '#lib/components/ui/confirm.svelte.js';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import {
		DEFAULT_REPOSITORY,
		parseRepository,
		passwordFile,
		type RepositoryConfig
	} from './restic';
	import RepositoryForm from './RepositoryForm.svelte';

	let {
		name,
		repo,
		ready
	}: {
		/** the restic project */
		name: string;
		repo: RepositoryConfig & { unmounted: boolean; projects: string[] };
		/** the restic container runs */
		ready: boolean;
	} = $props();

	const info = $derived(parseRepository(repo.repository));
	const settings = $derived({ retention: repo.retention, pruneSchedule: repo.pruneSchedule });
	// re-mount the form whenever the stored settings change
	const key = $derived(JSON.stringify(settings));

	type Kind = 'unlock' | 'unlock-all' | 'check' | 'prune';
	let running = $state<Kind | null>(null);
	let removing = $state(false);

	async function start(kind: Kind) {
		running = kind;
		try {
			openJob((await repositoryMaintenance({ name, repository: repo.name, kind })).jobId);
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

	async function remove() {
		const used = repo.projects.length
			? ` ${repo.projects.join(', ')} ${repo.projects.length === 1 ? 'is' : 'are'} no longer backed up to it.`
			: '';
		const ok = await confirm({
			title: `Remove repository ${repo.name}?`,
			description: `Its profile is removed from profiles.yaml.${used} The snapshots stay in the repository, and conf/${passwordFile(repo.name)} is kept to restore them.`,
			confirmLabel: 'Remove',
			danger: true
		});
		if (!ok) return;
		removing = true;
		try {
			const res = await removeRepositoryFrom({ name, repository: repo.name });
			if (res.error) toast.error('Could not remove the repository', res.error);
			else toast.success(`Repository ${repo.name} removed`);
		} catch (e) {
			toast.error('Could not remove the repository', e);
		} finally {
			removing = false;
		}
	}
</script>

<Card
	title={repo.name}
	description={info ? `${info.label} · ${info.location}` : 'No repository in profiles.yaml'}
>
	{#snippet actions()}
		<Button
			size="icon-sm"
			variant="ghost"
			title="Check"
			aria-label="Check {repo.name}"
			onclick={() => start('check')}
			loading={running === 'check'}
			disabled={!ready || !!running}><ShieldCheck /></Button
		>
		{#if repo.retention}
			<Button
				size="icon-sm"
				variant="ghost"
				title="Prune now"
				aria-label="Prune {repo.name} now"
				onclick={prune}
				loading={running === 'prune'}
				disabled={!ready || !!running}><Eraser /></Button
			>
		{/if}
		<Button
			size="icon-sm"
			variant="ghost"
			title="Remove stale locks"
			aria-label="Remove stale locks of {repo.name}"
			onclick={unlock}
			loading={running?.startsWith('unlock')}
			disabled={!ready || !!running}><LockOpen /></Button
		>
		{#if repo.name !== DEFAULT_REPOSITORY}
			<Button
				size="icon-sm"
				variant="ghost"
				title="Remove repository"
				aria-label="Remove repository {repo.name}"
				onclick={remove}
				loading={removing}><Trash2 /></Button
			>
		{/if}
	{/snippet}

	<div class="grid gap-5">
		{#if repo.unmounted}
			<Alert size="sm" tone="warning" icon={CircleAlert}>
				The folder is not mounted into the restic container yet. Deploy
				<a href="/projects/{name}" class="text-link hover:underline">{name}</a> to mount it.
			</Alert>
		{/if}
		<p class="text-xs text-zinc-500">
			{#if repo.projects.length}
				Backs up {repo.projects.join(', ')}.
			{:else}
				No project is backed up to this repository.
			{/if}
		</p>
		{#key key}
			<RepositoryForm {name} repository={repo.name} {settings} />
		{/key}
	</div>
</Card>
