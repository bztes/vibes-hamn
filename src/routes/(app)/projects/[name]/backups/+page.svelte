<script lang="ts">
	import Backups from '#lib/backup/Backups.svelte';

	let { params } = $props();
</script>

<Backups name={params.name} />
