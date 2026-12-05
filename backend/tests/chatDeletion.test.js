import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { deleteConversation } from '../src/controllers/chatController.js';
import Conversation from '../src/models/Conversation.js';
import Message from '../src/models/Message.js';
import Task from '../src/models/Task.js';

describe('Conversation deletion', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('deletes the conversation and cleans up its messages and tasks concurrently for its owner', async () => {
    const conversation = { _id: 'conversation-1' };
    const deleteConversationSpy = jest.spyOn(Conversation, 'findOneAndDelete').mockResolvedValue(conversation);
    const deleteMessagesSpy = jest.spyOn(Message, 'deleteMany').mockResolvedValue({ deletedCount: 8 });
    const deleteTasksSpy = jest.spyOn(Task, 'deleteMany').mockResolvedValue({ deletedCount: 3 });
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };

    await deleteConversation(
      { params: { id: 'conversation-1' }, user: { _id: 'user-1' } },
      response,
      jest.fn()
    );

    expect(deleteConversationSpy).toHaveBeenCalledWith({
      _id: 'conversation-1',
      userId: 'user-1',
    });
    expect(deleteMessagesSpy).toHaveBeenCalledWith({
      conversationId: conversation._id,
      userId: 'user-1',
    });
    expect(deleteTasksSpy).toHaveBeenCalledWith({
      conversationId: conversation._id,
      userId: 'user-1',
    });
    expect(response.body).toEqual({ success: true, message: 'Conversation deleted.' });
  });

  it('does not delete child records when the conversation is not owned by the user', async () => {
    jest.spyOn(Conversation, 'findOneAndDelete').mockResolvedValue(null);
    const deleteMessagesSpy = jest.spyOn(Message, 'deleteMany').mockResolvedValue({ deletedCount: 0 });
    const deleteTasksSpy = jest.spyOn(Task, 'deleteMany').mockResolvedValue({ deletedCount: 0 });
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };

    await deleteConversation(
      { params: { id: 'conversation-1' }, user: { _id: 'user-2' } },
      response,
      jest.fn()
    );

    expect(response.statusCode).toBe(404);
    expect(deleteMessagesSpy).not.toHaveBeenCalled();
    expect(deleteTasksSpy).not.toHaveBeenCalled();
  });
});
