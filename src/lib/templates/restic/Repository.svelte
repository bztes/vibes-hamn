<script lang="ts">
	import { CircleAlert, CirclePause, Plus } from '@lucide/svelte';
	import { addRepositoryTo, getRepositories } from './restic.remote';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import type { ResticValues } from './index';
	import {
		DEFAULT_PRUNE_SCHEDULE,
		DEFAULT_RETENTION,
		passwordFile,
		repositoryNameProblem
	} from './restic';
	import Form from './Form.svelte';
	import RepositoryCard from './RepositoryCard.svelte';

	let { name }: { name: string } = $props();

	const data = $derived(await getRepositories(name));
	const restic = $derived(data.restic);
	const ready = $derived(restic.state === 'ready');

	// add a repository
	const blank = (): ResticValues => ({
		repository: '',
		restUser: '',
		restPassword: '',
		password: '',
		...DEFAULT_RETENTION,
		appendOnly: false
	});
	let open = $state(false);
	let repoName = $state('');
	let values = $state(blank());
	let adding = $state(false);
	let problem = $state<string | null>(null);

	const nameProblem = $derived(
		repoName
			? repositoryNameProblem(
					repoName,
					data.repositories.map((r) => r.name)
				)
			: null
	);

	function openAdd() {
		repoName = '';
		values = blank();
		problem = null;
		open = true;
	}

	async function add() {
		adding = true;
		problem = null;
		try {
			const { appendOnly, keepDaily, keepWeekly, keepMonthly, ...rest } = values;
			const res = await addRepositoryTo({
				name,
				repository: {
					...rest,
					name: repoName,
					retention: appendOnly
						? null
						: {
								keepDaily: Number(keepDaily) || 0,
								keepWeekly: Number(keepWeekly) || 0,
								keepMonthly: Number(keepMonthly) || 0
							},
					pruneSchedule: appendOnly ? '' : DEFAULT_PRUNE_SCHEDULE
				}
			});
			if (res.error) problem = res.error;
			else {
				open = false;
				toast.success(`Repository ${repoName} added`);
			}
		} catch (e) {
			toast.error('Could not add the repository', e);
		} finally {
			adding = false;
		}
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

	{#if data.parseError}
		<Alert tone="danger" icon={CircleAlert} title="profiles.yaml could not be read">
			{data.parseError}. Fix it in the
			<a href="/projects/{name}/files" class="text-link hover:underline">Files tab</a>.
		</Alert>
	{:else}
		<div class="flex flex-wrap items-center justify-between gap-3">
			<p class="max-w-prose text-sm text-zinc-500">
				Each project chooses the repositories it is backed up to in its Backups tab. The
				repositories are profiles in <code class="font-mono text-xs">conf/profiles.yaml</code>.
			</p>
			<Button size="sm" variant="primary" onclick={openAdd}><Plus /> Add repository</Button>
		</div>
		{#each data.repositories as repo (repo.name)}
			<RepositoryCard {name} {repo} {ready} />
		{/each}
		<p class="text-xs text-zinc-500">
			A repository's location and password are fixed once it has snapshots. To move one, edit
			<code class="font-mono">conf/profiles.yaml</code> in the
			<a href="/projects/{name}/files" class="text-link hover:underline">Files tab</a>. Credentials
			of S3, B2 and other remote repositories go into <code class="font-mono">.env</code>, or into
			the
			<code class="font-mono">env</code> of a profile.
		</p>
	{/if}
</div>

<Dialog bind:open title="Add repository" size="lg">
	<div class="grid gap-5">
		<Field label="Name" hint="e.g. offsite — lowercase letters and digits" for="repo-name">
			<Input
				id="repo-name"
				bind:value={repoName}
				placeholder="offsite"
				aria-invalid={!!nameProblem}
				spellcheck={false}
				autocomplete="off"
				mono
			/>
			{#if nameProblem}
				<p class="text-xs text-red-600 dark:text-red-400">{nameProblem}</p>
			{/if}
		</Field>
		<Form bind:values intro={false} passwordFile={passwordFile(repoName || 'name')} />
		{#if problem}
			<ErrorOutput text={problem} />
		{/if}
	</div>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
		<Button
			variant="primary"
			onclick={add}
			loading={adding}
			disabled={adding || !repoName || !!nameProblem || !values.password.trim()}
			><Plus /> Add</Button
		>
	{/snippet}
</Dialog>
