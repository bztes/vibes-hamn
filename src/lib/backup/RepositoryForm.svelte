<script lang="ts">
	import { Save } from '@lucide/svelte';
	import { saveRepositorySettings } from './backup.remote';
	import Button from '#lib/components/ui/Button.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { DEFAULT_PRUNE_SCHEDULE, DEFAULT_RETENTION, type RepositorySettings } from './restic';

	let { repository, settings }: { repository: string; settings: RepositorySettings } = $props();

	// the parent re-mounts this component when the stored settings change
	// svelte-ignore state_referenced_locally
	const initial = settings;
	let form = $state({
		appendOnly: initial.retention === null,
		keepDaily: initial.retention?.keepDaily ?? DEFAULT_RETENTION.keepDaily,
		keepWeekly: initial.retention?.keepWeekly ?? DEFAULT_RETENTION.keepWeekly,
		keepMonthly: initial.retention?.keepMonthly ?? DEFAULT_RETENTION.keepMonthly,
		prune: initial.retention === null || initial.pruneSchedule !== '',
		pruneSchedule: initial.pruneSchedule || DEFAULT_PRUNE_SCHEDULE
	});
	// svelte-ignore state_referenced_locally
	const id = `repo-${repository}`;
	let saving = $state(false);
	let problem = $state<string | null>(null);

	const draft = $derived<RepositorySettings>(
		form.appendOnly
			? { retention: null, pruneSchedule: '' }
			: {
					retention: {
						keepDaily: Number(form.keepDaily) || 0,
						keepWeekly: Number(form.keepWeekly) || 0,
						keepMonthly: Number(form.keepMonthly) || 0
					},
					pruneSchedule: form.prune ? form.pruneSchedule.trim() : ''
				}
	);
	const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(initial));

	async function save() {
		saving = true;
		problem = null;
		try {
			const res = await saveRepositorySettings({ repository, ...draft });
			if (res.error) problem = res.error;
			else toast.success(`Settings of ${repository} saved`);
		} catch (e) {
			toast.error('Could not save the repository settings', e);
		} finally {
			saving = false;
		}
	}
</script>

<div class="grid gap-5">
	<Switch
		bind:checked={form.appendOnly}
		label="Append-only repository"
		description="The repository refuses deletes, e.g. rest-server --append-only. Old snapshots are then neither forgotten nor pruned by Hamn."
	/>

	{#if !form.appendOnly}
		<div class="grid gap-5 sm:grid-cols-3">
			<Field label="Keep daily" for="{id}-daily">
				<Input id="{id}-daily" bind:value={form.keepDaily} type="number" min="0" />
			</Field>
			<Field label="Keep weekly" for="{id}-weekly">
				<Input id="{id}-weekly" bind:value={form.keepWeekly} type="number" min="0" />
			</Field>
			<Field label="Keep monthly" for="{id}-monthly">
				<Input id="{id}-monthly" bind:value={form.keepMonthly} type="number" min="0" />
			</Field>
		</div>
		<p class="-mt-2 text-xs text-zinc-500">
			Applied to each project after its backup. Older snapshots are forgotten.
		</p>

		<div class="grid gap-5 md:grid-cols-2">
			<Switch
				bind:checked={form.prune}
				label="Prune on a schedule"
				description="Removes the data of forgotten snapshots from the repository and frees the space."
			/>
			{#if form.prune}
				<Field
					label="Prune schedule"
					hint="e.g. Sun 04:00 or *-*-01 03:00. Waits for running backups."
					for="{id}-prune"
				>
					<Input
						id="{id}-prune"
						bind:value={form.pruneSchedule}
						placeholder={DEFAULT_PRUNE_SCHEDULE}
						mono
					/>
				</Field>
			{/if}
		</div>
	{/if}

	{#if problem}
		<ErrorOutput text={problem} />
	{/if}

	<div class="flex justify-end border-t border-zinc-100 pt-4 dark:border-zinc-800/60">
		<Button variant="primary" onclick={save} loading={saving} disabled={!dirty || saving}
			><Save /> Save</Button
		>
	</div>
</div>
