import { requireRole } from '../auth.js';
import { fail } from '../validation.js';
import { validateOperation, withTimes } from '../operation.js';

export function registrarConfiguracoes(app, db) {
  const admin = requireRole('administrador');
  app.patch('/api/operation', admin, async (req, res) => {
    const rules = validateOperation(req.body);
    await db.collection('configuracoes').updateOne(
      { _id: 'operacao' },
      { $set: { rules, updatedAt: new Date(), updatedBy: req.user._id } },
      { upsert: true }
    );
    res.json(withTimes(rules));
  });

  app.post('/api/terms/pigmentation/publish', admin, async (req, res) => {
    const { title, content, version } = req.body;
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 ||
        typeof content !== 'string' || !content.trim() || content.trim().length > 5000) {
      fail('Informe um título e um texto de até 5.000 caracteres.');
    }
    const terms = db.collection('termos');
    const current = await terms.findOne({ serviceId: '3', active: true });
    if ((current?.version ?? null) !== version) fail('O termo foi atualizado. Recarregue a página.', 409);
    const updated = { title: title.trim(), content: content.trim() };
    if (current && current.title === updated.title && current.content === updated.content) {
      return res.sendStatus(204);
    }
    const publishedAt = new Date();
    if (!current) {
      try {
        await terms.insertOne({
          _id: 'pigmentacao-publicado', serviceId: '3', ...updated, version: 1,
          active: true, publishedAt, publishedBy: req.user._id
        });
      } catch (error) {
        if (error.code === 11000) fail('O termo foi publicado em outra aba. Recarregue a página.', 409);
        throw error;
      }
    } else {
      // O ID e a versão identificam cada aceite. Arquive o texto anterior no mesmo update.
      const result = await terms.updateOne(
        { _id: current._id, version: current.version, active: true },
        {
          $set: {
            ...updated, version: (Number(current.version) || 0) + 1,
            publishedAt, publishedBy: req.user._id
          },
          $push: { previousVersions: {
            title: current.title, content: current.content, version: current.version,
            publishedAt: current.publishedAt || current.createdAt || null
          } }
        }
      );
      if (!result.matchedCount) fail('O termo foi atualizado. Recarregue a página.', 409);
    }
    res.sendStatus(204);
  });
}
