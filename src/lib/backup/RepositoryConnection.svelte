<script lang="ts">
	import { Save } from '@lucide/svelte';
	import { saveRepositoryConnection } from './backup.remote';
	import Button from '#lib/components/ui/Button.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { untrack } from 'svelte';
	import EnvField from './EnvField.svelte';
	import RepositoryUrlField from './RepositoryUrlField.svelte';
	import { envTemplate, parseEnv, parseRepository } from './restic';

	let {
		open = $bindable(),
		repo
	}: {
		open: boolean;
		repo: { name: string; repository: string; envKeys: string[] };
	} = $props();

	let url = $state('');
	let env = $state('');
	let saving = $state(false);
	let problem = $state<string | null>(null);

	const info = $derived(parseRepository(url));
	const parsed = $derived(parseEnv(env));
	const id = $derived(`repo-${repo.name}-connection`);

	// start from the stored values each time the dialog opens (not when they refresh)
	$effect.pre(() => {
		if (!open) return;
		untrack(() => {
			url = repo.repository;
			// the names only: empty values keep the stored ones
			env = envTemplate(repo.envKeys);
			problem = null;
		});
	});

	async function save() {
		saving = true;
		problem = null;
		try {
			const res = await saveRepositoryConnection({
				repository: repo.name,
				url,
				env: parsed.env
			});
			if (res.error) problem = res.error;
			else {
				open = false;
				toast.success(`Connection of ${repo.name} saved`);
			}
		} catch (e) {
			toast.error('Could not save the connection', e);
		} finally {
			saving = false;
		}
	}
</script>

<Dialog
	bind:open
	title="Connection of {repo.name}"
	description="Where the repository is. The encryption password stays the same, so the location has to hold this repository."
>
	<form
		id="{id}-form"
		class="grid gap-5"
		onsubmit={(e) => {
			e.preventDefault();
			void save();
		}}
	>
		<RepositoryUrlField bind:value={url} id="{id}-url" />
		<EnvField bind:value={env} backend={info?.backend} stored={repo.envKeys.length > 0} />
		{#if problem}
			<ErrorOutput text={problem} />
		{/if}
	</form>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
		<Button
			type="submit"
			form="{id}-form"
			variant="primary"
			loading={saving}
			disabled={saving || !info || !!info.problem || !!parsed.problem}><Save /> Save</Button
		>
	{/snippet}
</Dialog>
