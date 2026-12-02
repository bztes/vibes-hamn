<script lang="ts">
	import { DatabaseBackup, Plus } from '@lucide/svelte';
	import { addBackupRepository, getRepositories } from './backup.remote';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import {
		DEFAULT_PRUNE_SCHEDULE,
		DEFAULT_REPOSITORY,
		parseEnv,
		repositoryNameProblem
	} from './restic';
	import RepositoryFields, { blankRepository } from './RepositoryFields.svelte';
	import RepositoryCard from './RepositoryCard.svelte';

	const repositories = $derived(await getRepositories());

	let open = $state(false);
	let repoName = $state('');
	let values = $state(blankRepository());
	let adding = $state(false);
	let problem = $state<string | null>(null);

	const nameProblem = $derived(
		repoName
			? repositoryNameProblem(
					repoName,
					repositories.map((r) => r.name)
				)
			: null
	);
	const env = $derived(parseEnv(values.env));

	function openAdd() {
		// the first one is the default of new backup settings
		repoName = repositories.length ? '' : DEFAULT_REPOSITORY;
		values = blankRepository();
		problem = null;
		open = true;
	}

	async function add() {
		adding = true;
		problem = null;
		try {
			const { appendOnly, keepDaily, keepWeekly, keepMonthly, repository, password } = values;
			const res = await addBackupRepository({
				name: repoName,
				repository,
				password,
				restUser: values.restUser,
				restPassword: values.restPassword,
				env: env.env,
				retention: appendOnly
					? null
					: {
							keepDaily: Number(keepDaily) || 0,
							keepWeekly: Number(keepWeekly) || 0,
							keepMonthly: Number(keepMonthly) || 0
						},
				pruneSchedule: appendOnly ? '' : DEFAULT_PRUNE_SCHEDULE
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

<div id="repositories" class="grid scroll-mt-20 gap-5">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h2 class="text-base font-semibold text-zinc-900 dark:text-zinc-100">Backup repositories</h2>
			<p class="max-w-prose text-sm text-zinc-500">
				Where projects are backed up, with their retention and prune schedule.
			</p>
		</div>
		<Button size="sm" variant="primary" onclick={openAdd}><Plus /> Add repository</Button>
	</div>
	{#each repositories as repo (repo.name)}
		<RepositoryCard {repo} />
	{:else}
		<Card>
			<EmptyState
				icon={DatabaseBackup}
				title="No repository yet"
				description="Add a repository to back up projects: a folder on this host or a remote restic repository."
			/>
		</Card>
	{/each}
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
		<RepositoryFields bind:values />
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
			disabled={adding || !repoName || !!nameProblem || !values.password.trim() || !!env.problem}
			><Plus /> Add</Button
		>
	{/snippet}
</Dialog>
