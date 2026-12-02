<script lang="ts" module>
	import { DEFAULT_RETENTION } from './restic';

	export interface RepositoryValues {
		/** folder on this host or restic repository string */
		repository: string;
		/** encrypts the repository */
		password: string;
		/** `KEY=value` lines, e.g. credentials of S3 */
		env: string;
		keepDaily: number;
		keepWeekly: number;
		keepMonthly: number;
		/** the repository refuses deletes: no retention and no prune */
		appendOnly: boolean;
	}

	export const blankRepository = (): RepositoryValues => ({
		repository: '',
		password: '',
		env: '',
		...DEFAULT_RETENTION,
		appendOnly: false
	});
</script>

<script lang="ts">
	import Field from '#lib/components/ui/Field.svelte';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import EnvField from './EnvField.svelte';
	import RepositoryUrlField from './RepositoryUrlField.svelte';
	import { parseRepository } from './restic';

	let { values = $bindable() }: { values: RepositoryValues } = $props();

	const info = $derived(parseRepository(values.repository));
</script>

<div class="grid gap-5">
	<div class="grid gap-5 md:grid-cols-2">
		<RepositoryUrlField bind:value={values.repository} id="restic-repository" />
		<Field label="Repository password" hint="Encrypts the repository." for="restic-password">
			<Input
				id="restic-password"
				bind:value={values.password}
				required
				type="password"
				autocomplete="new-password"
			/>
		</Field>
	</div>

	<EnvField bind:value={values.env} backend={info?.backend} />

	<Switch
		bind:checked={values.appendOnly}
		label="Append-only repository"
		description="The repository refuses deletes, e.g. rest-server --append-only. Old snapshots are then neither forgotten nor pruned by Hamn — do that with full access to the repository."
	/>

	{#if !values.appendOnly}
		<div class="grid gap-5 sm:grid-cols-3">
			<Field label="Keep daily" for="restic-daily">
				<Input id="restic-daily" bind:value={values.keepDaily} type="number" min="0" />
			</Field>
			<Field label="Keep weekly" for="restic-weekly">
				<Input id="restic-weekly" bind:value={values.keepWeekly} type="number" min="0" />
			</Field>
			<Field label="Keep monthly" for="restic-monthly">
				<Input id="restic-monthly" bind:value={values.keepMonthly} type="number" min="0" />
			</Field>
		</div>
	{/if}

	<Alert size="sm">
		Keep a copy of the password somewhere else. Without it the backups can't be restored — also not
		when Hamn's data folder is lost.
	</Alert>
</div>
