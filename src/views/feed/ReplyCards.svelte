<script lang="ts">
  // The Replies tab of a person's page: each reply they wrote says who it answered, quotes the post in two lines with
  // its song or its recommended item, and draws the reply with its votes, which work in place. A press on the card
  // that is not on a key opens the post's thread on its owner's page.
  import { answersName } from '../../api/community';
  import { session } from '../../app';
  import { icons } from '../../design/icons';
  import { text } from '../../strings/loc';
  import Byline from './Byline.svelte';
  import Face from './Face.svelte';
  import { feed } from './feed.svelte';
  import { insideKey, recommendLine, songLine } from './parts';
  import PostText from './PostText.svelte';
  import type { ReplyList } from './reply-list.svelte';
  import VoteKeys from './VoteKeys.svelte';

  let { list }: { list: ReplyList } = $props();

  const me = $derived(session.user?.userId ?? null);
</script>

{#if list.quiet}<p class="quiet">{text(list.quiet)}</p>{/if}
{#each list.items as item (`${item.reply.postId}/${item.reply.replyId}`)}
  {@const reply = item.reply}
  {@const post = item.post}
  {@const name = reply.authorDeleted ? text('Community_DeletedUser') : reply.authorName}
  {@const itemLine = post.recommend ? recommendLine(post.recommend) : post.song ? songLine(post.song) : null}
  <!-- The keys inside the card do everything a press on the card does, so the card itself needs no key of its own. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="card reply" onclick={(event) => !insideKey(event) && feed.openThread(item.ownerId, post.postId, post)}>
    <p class="context"><i class="icon">{icons.reply}</i><span>{text('Rpm_Profile_RepliedTo', answersName(item) || text('Community_DeletedUser'))}</span></p>
    {#if post.body.trim() || itemLine}
      <div class="quote">
        {#if post.body.trim()}<p class="said">{post.body.trim()}</p>{/if}
        {#if itemLine}<p class="item"><i class="icon">{post.recommend ? icons.bullhorn : icons.play}</i><span>{itemLine}</span></p>{/if}
      </div>
    {/if}
    <div class="row">
      <span class="photo"><Face userId={reply.authorDeleted ? null : reply.userId} hasAvatar={reply.hasAvatar} {name} size={28} /></span>
      <div class="words">
        <Byline {name} millis={reply.createdAt} gold={reply.authorSupporter} developer={reply.authorDeveloper} />
        <PostText body={reply.body} onMention={me ? (username) => void feed.openMention(username) : null} />
        <VoteKeys ups={reply.ups} downs={reply.downs} mine={reply.myVote} enabled={me !== null && reply.userId !== me} onVote={(value) => void list.vote(reply.replyId, value)} />
      </div>
    </div>
  </div>
{/each}

<style>
  .reply {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px 2px;
    cursor: pointer;
  }

  p {
    margin: 0;
  }

  .context,
  .item {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
    color: rgb(255 255 255 / 0.667);
    font-size: var(--feed-meta);
  }

  .context .icon {
    font-size: 10px;
  }

  .context span,
  .item span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .quote {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-left: 10px;
    border-left: 2px solid rgb(255 255 255 / 0.2);
  }

  .said {
    display: -webkit-box;
    overflow: hidden;
    color: rgb(255 255 255 / 0.6);
    font-size: var(--feed-body);
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow-wrap: anywhere;
  }

  .item {
    color: rgb(255 255 255 / 0.533);
  }

  .item .icon {
    flex: none;
    font-size: 9px;
  }

  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 10px;
  }

  .photo {
    align-self: start;
  }

  .words {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
</style>
