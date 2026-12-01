<script lang="ts">
	import { CircleAlert, CirclePause, LoaderCircle } from '@lucide/svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Alert from '#lib/components/ui/Alert.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import { getBackup } from './restic.remote';
	import BackupSettings from './BackupSettings.svelte';
	import Snapshots from './Snapshots.svelte';

	let { name }: { name: string } = $props();

	const backup = $derived(await getBackup(name));
	const restic = $derived(backup.restic);
	// re-mount the editor whenever the stored settings change
	const key = $derived(JSON.stringify([backup.settings, backup.volumes, backup.services]));
</script>

<div class="grid gap-5">
	{#if restic.state === 'stopped'}
		<Alert icon={CirclePause} title="Restic is not running">
			{#if restic.container}
				The container <code class="font-mono text-xs">{restic.container.name}</code> is
				{restic.container.state}.
			{:else}
				The restic project is not deployed.
			{/if}
			No backups run until it is started.
			{#if restic.project}
				<a href="/projects/{restic.project}" class="text-link hover:underline">Open project</a>
			{/if}
		</Alert>
	{/if}
	{#if restic.error}
		<Alert tone="danger" icon={CircleAlert} title="The backups could not be scheduled">
			Check <code class="font-mono text-xs">conf/profiles.yaml</code>
			{#if restic.project}
				in <a href="/projects/{restic.project}" class="text-link hover:underline"
					>{restic.project}</a
				>{/if}.
			<ErrorOutput plain class="mt-2" text={restic.error} />
		</Alert>
	{/if}

	{#if backup.isRestic}
		<Alert size="sm">
			Backs up the configuration of restic (<code class="font-mono text-xs">conf/</code>, including
			the password), not its cache. Restic can't restore its own project from here: restore it with
			restic directly. Still keep a copy of the password somewhere else — the backup is encrypted
			with it.
		</Alert>
	{/if}
	{#if backup.legacyHooks}
		<Alert tone="warning" size="sm" title="Backup hooks are no longer run">
			This project has backup hooks in <code class="font-mono text-xs">compose.meta.json</code>.
			Instead, its databases are stopped during backups and their volumes are backed up again; check
			the services below. The hooks are removed when you save the backup settings. Older snapshots
			hold database dumps in <code class="font-mono text-xs">.backup/</code>: after restoring one,
			load its dump by hand.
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
				services={backup.services}
				dir={backup.dir}
				repositories={backup.repositories}
				folderOnly={backup.isRestic}
			/>
		{/key}
		{#if restic.state === 'ready'}
			<!-- the repository can be slow or unreachable: don't hold back the settings -->
			<svelte:boundary>
				<Snapshots
					{name}
					dir={backup.dir}
					enabled={backup.settings !== null}
					canRestore={!backup.isSelf && !backup.isRestic}
					resticProject={restic.project}
				/>
				{#snippet pending()}
					<Card title="Snapshots" description="Backups of this project in the restic repository.">
						<div class="flex items-center gap-2 text-sm text-zinc-500">
							<LoaderCircle class="size-4 animate-spin" /> Reading the repository…
						</div>
					</Card>
				{/snippet}
			</svelte:boundary>
		{/if}
	{/if}
</div>
