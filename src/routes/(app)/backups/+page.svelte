<script lang="ts">
	import { getMe } from '#lib/remote/auth.remote.js';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import BackupPlans from '#lib/backup/BackupPlans.svelte';
	import Repositories from '#lib/backup/Repositories.svelte';

	const me = $derived(await getMe());
</script>

<svelte:head><title>Backups · Hamn</title></svelte:head>

<PageHeader
	title="Backups"
	description="Projects are backed up with restic, one after the other."
/>

<div class="mt-8 grid gap-8">
	<BackupPlans admin={me?.role === 'admin'} />
	{#if me?.role === 'admin'}
		<Repositories />
	{/if}
</div>
