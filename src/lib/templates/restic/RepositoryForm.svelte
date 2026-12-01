<script lang="ts">
	import { Save } from '@lucide/svelte';
	import { saveRepositorySettings } from './restic.remote';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { DEFAULT_PRUNE_SCHEDULE, type RepositorySettings } from './restic';

	let { name, settings }: { name: string; settings: RepositorySettings } = $props();

	// the parent re-mounts this component when the stored settings change
	// svelte-ignore state_referenced_locally
	const initial = settings;
	let form = $state({
		appendOnly: initial.retention === null,
		keepDaily: initial.retention?.keepDaily ?? 7,
		keepWeekly: initial.retention?.keepWeekly ?? 4,
		keepMonthly: initial.retention?.keepMonthly ?? 6,
		prune: initial.retention === null || initial.pruneSchedule !== '',
		pruneSchedule: initial.pruneSchedule || DEFAULT_PRUNE_SCHEDULE
	});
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
			const res = await saveRepositorySettings({ name, ...draft });
			if (res.error) problem = res.error;
			else toast.success('Repository settings saved');
		} catch (e) {
			toast.error('Could not save the repository settings', e);
		} finally {
			saving = false;
		}
	}
</script>

<Card
	title="Retention"
	description="Which snapshots are kept, for every project. Stored in conf/profiles.yaml."
>
	<div class="grid gap-5">
		<Switch
			bind:checked={form.appendOnly}
			label="Append-only repository"
			description="The repository refuses deletes, e.g. rest-server --append-only. Old snapshots are then neither forgotten nor pruned by Hamn."
		/>

		{#if !form.appendOnly}
			<div class="grid gap-5 sm:grid-cols-3">
				<Field label="Keep daily" for="repo-daily">
					<Input id="repo-daily" bind:value={form.keepDaily} type="number" min="0" />
				</Field>
				<Field label="Keep weekly" for="repo-weekly">
					<Input id="repo-weekly" bind:value={form.keepWeekly} type="number" min="0" />
				</Field>
				<Field label="Keep monthly" for="repo-monthly">
					<Input id="repo-monthly" bind:value={form.keepMonthly} type="number" min="0" />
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
						hint="resticprofile syntax, e.g. Sun 04:00 or *-*-01 03:00."
						for="repo-prune"
					>
						<Input
							id="repo-prune"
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
</Card>
