<script lang="ts">
	import { CircleAlert, LoaderCircle } from '@lucide/svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Alert from '#lib/components/ui/Alert.svelte';
	import { getMe } from '#lib/remote/auth.remote.js';
	import { getBackup } from './backup.remote';
	import BackupSettings from './BackupSettings.svelte';
	import Snapshots from './Snapshots.svelte';

	let { name }: { name: string } = $props();

	const backup = $derived(await getBackup(name));
	const me = $derived(await getMe());
	// re-mount the editor whenever the stored settings change
	const key = $derived(
		JSON.stringify([
			backup.settings,
			backup.volumes,
			backup.hasDatabase,
			backup.repositories,
			backup.schedules.map((s) => [s.name, s.calendar])
		])
	);
</script>

<div class="grid gap-5">
	{#if backup.repositories.length === 0}
		<Alert icon={CircleAlert} title="No backup repository yet">
			Backups need a repository: a folder on this host or a remote restic repository.
			{#if me?.role === 'admin'}
				<a href="/backups#repositories" class="text-link hover:underline">Add one under Backups</a>.
			{:else}
				An admin can add one under Backups.
			{/if}
		</Alert>
	{/if}
	{#if backup.isSelf}
		<Alert size="sm">
			Hamn backs up its own project folder without stopping itself, and can't restore it: restore it
			with restic directly.
		</Alert>
	{/if}
	{#if backup.parseError}
		<p class="text-sm text-red-600 dark:text-red-400">
			The compose file could not be parsed: {backup.parseError}
		</p>
	{:else}
		{#key key}
			<BackupSettings
				{name}
				settings={backup.settings}
				volumes={backup.volumes}
				hasDatabase={backup.hasDatabase}
				dir={backup.dir}
				repositories={backup.repositories}
				schedules={backup.schedules}
			/>
		{/key}
		{#if backup.repositories.length}
			<!-- the repository can be slow or unreachable: don't hold back the settings -->
			<svelte:boundary>
				<Snapshots
					{name}
					dir={backup.dir}
					enabled={backup.settings !== null}
					canRestore={!backup.isSelf}
					next={backup.schedules.find((s) => s.name === backup.settings?.schedule)?.next ?? null}
				/>
				{#snippet pending()}
					<Card title="Snapshots" description="Backups of this project in its repositories.">
						<div class="flex items-center gap-2 text-sm text-zinc-500">
							<LoaderCircle class="size-4 animate-spin" /> Reading the repository…
						</div>
					</Card>
				{/snippet}
			</svelte:boundary>
		{/if}
	{/if}
</div>
